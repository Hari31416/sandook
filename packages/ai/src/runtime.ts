// Runs the jobs of all apps: one at a time, on one worker that holds one model. Ending the worker is
// the only thing that frees all its memory, and the only way to stop code that is running.
import { SdkError } from '@sandook/sdk';
import type { OcrPage, Reply, Request } from './protocol.js';

export const MAX_PAGES = 500;
const IDLE_MS = 2 * 60_000;

/** The part of `Worker` this uses, so tests can provide one. */
export interface ModelWorker {
  onmessage: ((event: MessageEvent<Reply>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage(message: Request): void;
  terminate(): void;
}

/** Lets one tab at a time hold a model. */
export interface Turn {
  /** Resolves, once it is this tab's turn, to a function that ends it. */
  take(signal: AbortSignal): Promise<() => void>;
  /** Called when another tab starts to wait. */
  onWanted(fn: () => void): void;
}

export interface RuntimeOptions {
  spawn(): Promise<ModelWorker>;
  turn: Turn;
  /** The model that is loaded changed. */
  onLoaded?(): void;
  idleMs?: number;
}

export interface OcrJob {
  /** Jobs with another `key` need another worker. */
  model: { id: string; key: string; files(): Promise<Map<string, Blob>> };
  file: Blob;
  signal?: AbortSignal;
  onProgress?(done: number, total: number): void;
}

export interface Runtime {
  ocr(job: OcrJob): Promise<OcrPage[]>;
  /** The ID of the model in memory. */
  loaded(): string | undefined;
  /** For a model that is being deleted. Its running job fails with `cancelled`. */
  unload(model: string): void;
  close(): void;
}

/** The worker is gone, or cannot be used any more. */
class Crash extends Error {}

interface Loaded {
  id: string;
  key: string;
  ask(request: Request): Promise<Reply>;
  /** Rejects what it was asked. */
  end(reason: Error): void;
}

interface Queued {
  job: OcrJob;
  stop: AbortController;
  resolve(pages: OcrPage[]): void;
  reject(error: unknown): void;
}

const cancelled = () => new SdkError('cancelled');

export function createRuntime(options: RuntimeOptions): Runtime {
  const { spawn, turn, onLoaded = () => {}, idleMs = IDLE_MS } = options;
  const queue: Queued[] = [];
  let running: Queued | undefined;
  let loaded: Loaded | undefined;
  let endTurn: (() => void) | undefined;
  let wanted = false;
  let closed = false;
  let idle: ReturnType<typeof setTimeout> | undefined;

  function drop(reason: Error = cancelled()) {
    if (!loaded) return;
    const old = loaded;
    loaded = undefined;
    old.end(reason);
    onLoaded();
  }

  /** Lets another tab have its turn. */
  function yieldTurn() {
    clearTimeout(idle);
    drop();
    endTurn?.();
    endTurn = undefined;
    wanted = false;
  }

  turn.onWanted(() => {
    wanted = true;
    if (!running) yieldTurn();
  });

  async function load(job: OcrJob, signal: AbortSignal): Promise<Loaded> {
    if (loaded?.key === job.model.key) return loaded;
    drop();
    const files = await job.model.files();
    const worker = await spawn();
    if (signal.aborted) {
      worker.terminate();
      throw cancelled();
    }
    let settle: { resolve(reply: Reply): void; reject(error: Error): void } | undefined;
    const made: Loaded = {
      id: job.model.id,
      key: job.model.key,
      ask: (request) =>
        new Promise((resolve, reject) => {
          settle = { resolve, reject };
          worker.postMessage(request);
        }),
      end: (reason) => {
        worker.onmessage = null;
        worker.onerror = null;
        worker.terminate();
        settle?.reject(reason);
      },
    };
    worker.onmessage = ({ data }) => {
      if (data.type === 'broken') drop(new Crash(data.message));
      else settle?.resolve(data);
    };
    worker.onerror = (event) => {
      event.preventDefault?.();
      drop(new Crash(event.message));
    };
    loaded = made;
    await made.ask({ type: 'load', model: job.model.id, files });
    onLoaded();
    return made;
  }

  async function open(job: OcrJob, signal: AbortSignal) {
    const model = await load(job, signal);
    const reply = await model.ask({ type: 'open', file: job.file });
    if (reply.type === 'unreadable') throw new SdkError('invalid', reply.message);
    if (reply.type !== 'opened') throw new Crash('unexpected reply');
    return { model, pages: reply.pages };
  }

  async function read(job: OcrJob, signal: AbortSignal): Promise<OcrPage[]> {
    const pages: OcrPage[] = [];
    let crashes = 0;
    let current: Awaited<ReturnType<typeof open>> | undefined;
    let total = 1;
    while (pages.length < total) {
      let opened = false;
      try {
        if (!current) {
          current = await open(job, signal);
          total = current.pages;
          if (total > MAX_PAGES) {
            throw new SdkError('invalid', `This file has more than ${MAX_PAGES} pages.`);
          }
          if (pages.length === 0) job.onProgress?.(0, total);
          if (total === 0) break;
        }
        opened = true;
        const reply = await current.model.ask({ type: 'page', number: pages.length + 1 });
        if (reply.type !== 'page') throw new Crash('unexpected reply');
        pages.push(reply.page);
        crashes = 0;
      } catch (error) {
        if (!(error instanceof Crash)) throw error;
        console.error(error);
        drop(error);
        current = undefined;
        if (++crashes === 2) {
          throw new SdkError('internal', 'The model stopped working.');
        }
        // A file that was not even open yet is tried again as a whole.
        if (!opened) continue;
        pages.push({ markdown: '', source: 'failed' });
      }
      job.onProgress?.(pages.length, total);
    }
    return pages;
  }

  async function perform({ job, stop }: Queued): Promise<OcrPage[]> {
    const { signal } = stop;
    endTurn ??= await turn.take(signal);
    if (signal.aborted) throw cancelled();
    const onAbort = () => drop();
    signal.addEventListener('abort', onAbort);
    try {
      return await read(job, signal);
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  }

  async function next() {
    if (running || closed) return;
    running = queue.shift();
    if (!running) {
      if (wanted) yieldTurn();
      else if (endTurn) idle = setTimeout(yieldTurn, idleMs);
      return;
    }
    clearTimeout(idle);
    if (wanted) yieldTurn();
    const current = running;
    try {
      const pages = await perform(current);
      if (current.stop.signal.aborted) throw cancelled();
      current.resolve(pages);
    } catch (error) {
      current.reject(current.stop.signal.aborted ? cancelled() : error);
    }
    running = undefined;
    void next();
  }

  return {
    ocr: (job) =>
      new Promise((resolve, reject) => {
        if (closed || job.signal?.aborted) return reject(cancelled());
        const stop = new AbortController();
        const onAbort = () => {
          stop.abort();
          const at = queue.indexOf(entry);
          if (at < 0) return;
          queue.splice(at, 1);
          entry.reject(cancelled());
        };
        const settled = () => job.signal?.removeEventListener('abort', onAbort);
        const entry: Queued = {
          job,
          stop,
          resolve: (pages) => (settled(), resolve(pages)),
          reject: (error) => (settled(), reject(error)),
        };
        job.signal?.addEventListener('abort', onAbort);
        queue.push(entry);
        void next();
      }),
    loaded: () => loaded?.id,
    unload: (model) => {
      if (running?.job.model.id === model) running.stop.abort();
      if (loaded?.id === model) drop();
    },
    close: () => {
      closed = true;
      running?.stop.abort();
      queue.splice(0).forEach(({ reject }) => reject(cancelled()));
      yieldTurn();
    },
  };
}

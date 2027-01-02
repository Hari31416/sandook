import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRuntime, type ModelWorker, type OcrJob, type RuntimeOptions } from '../src/index.js';
import type { Reply, Request } from '../src/protocol.js';

type Script = (request: Request) => Reply | 'hang' | 'crash';

const pages =
  (count: number): Script =>
  (request) => {
    if (request.type === 'load') return { type: 'loaded' };
    if (request.type === 'open') return { type: 'opened', pages: count };
    return { type: 'page', page: { markdown: `page ${request.number}`, source: 'ocr' } };
  };

class FakeWorker implements ModelWorker {
  onmessage: ModelWorker['onmessage'] = null;
  onerror: ModelWorker['onerror'] = null;
  ended = false;
  asked: Request[] = [];
  constructor(private script: Script) {}
  postMessage(request: Request) {
    this.asked.push(request);
    queueMicrotask(() => {
      if (this.ended) return;
      const reply = this.script(request);
      if (reply === 'crash') this.onerror?.({ message: 'boom' } as ErrorEvent);
      else if (reply !== 'hang') this.onmessage?.({ data: reply } as MessageEvent<Reply>);
    });
  }
  terminate() {
    this.ended = true;
  }
}

function setup(script: Script = pages(1), options: Partial<RuntimeOptions> = {}) {
  const workers: FakeWorker[] = [];
  let want = () => {};
  const turns = { taken: 0, ended: 0 };
  const runtime = createRuntime({
    spawn: async () => {
      const worker = new FakeWorker(script);
      workers.push(worker);
      return worker;
    },
    turn: {
      take: async () => {
        turns.taken++;
        return () => void turns.ended++;
      },
      onWanted: (fn) => void (want = fn),
    },
    idleMs: 1000,
    ...options,
  });
  return { runtime, workers, turns, want: () => want() };
}

const job = (more: Partial<OcrJob> = {}, id = 'small'): OcrJob => ({
  model: { id, key: id, files: async () => new Map() },
  file: new Blob(['x']),
  ...more,
});
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('jobs', () => {
  it('reads the pages in order and reports each', async () => {
    const { runtime } = setup(pages(3));
    const progress: [number, number][] = [];
    const result = await runtime.ocr(job({ onProgress: (...at) => progress.push(at) }));
    expect(result.map(({ markdown }) => markdown)).toEqual(['page 1', 'page 2', 'page 3']);
    expect(progress).toEqual([
      [0, 3],
      [1, 3],
      [2, 3],
      [3, 3],
    ]);
  });

  it('runs one at a time, in order, on one worker', async () => {
    const { runtime, workers } = setup(pages(2));
    const done: string[] = [];
    await Promise.all(
      ['a', 'b', 'c'].map((name) => runtime.ocr(job()).then(() => done.push(name))),
    );
    expect(done).toEqual(['a', 'b', 'c']);
    expect(workers).toHaveLength(1);
    expect(workers[0]?.asked.map(({ type }) => type)).toEqual([
      'load',
      ...['a', 'b', 'c'].flatMap(() => ['open', 'page', 'page']),
    ]);
  });

  it('ends one model before it loads another', async () => {
    const { runtime, workers } = setup();
    await runtime.ocr(job());
    expect(runtime.loaded()).toBe('small');
    await runtime.ocr(job({}, 'large'));
    expect(workers.map(({ ended }) => ended)).toEqual([true, false]);
    expect(runtime.loaded()).toBe('large');
  });

  it('refuses files that are unreadable or too long, and goes on with the next job', async () => {
    let reply: Reply = { type: 'unreadable', message: 'It is locked.' };
    const { runtime, workers } = setup((request) =>
      request.type === 'open' ? reply : pages(1)(request),
    );
    await expect(runtime.ocr(job())).rejects.toMatchObject({
      code: 'invalid',
      message: 'It is locked.',
    });
    reply = { type: 'opened', pages: 501 };
    await expect(runtime.ocr(job())).rejects.toMatchObject({ code: 'invalid' });
    reply = { type: 'opened', pages: 1 };
    await expect(runtime.ocr(job())).resolves.toHaveLength(1);
    expect(workers).toHaveLength(1);
  });

  it('reports a model whose files cannot be read', async () => {
    const { runtime } = setup();
    const files = () => Promise.reject(new Error('gone'));
    const broken = job({ model: { id: 'small', key: 'small', files } });
    await expect(runtime.ocr(broken)).rejects.toThrow('gone');
    await expect(runtime.ocr(job())).resolves.toHaveLength(1);
  });
});

describe('cancelling', () => {
  it('drops a job that waits without touching the one that runs', async () => {
    let hang = true;
    const { runtime, workers } = setup((request) =>
      request.type === 'page' && hang ? 'hang' : pages(1)(request),
    );
    const stopFirst = new AbortController();
    const stopSecond = new AbortController();
    const first = runtime.ocr(job({ signal: stopFirst.signal }));
    const second = runtime.ocr(job({ signal: stopSecond.signal }));
    const third = runtime.ocr(job());
    await settle();
    stopSecond.abort();
    await expect(second).rejects.toMatchObject({ code: 'cancelled' });
    expect(workers[0]?.ended).toBe(false);

    hang = false;
    stopFirst.abort();
    await expect(first).rejects.toMatchObject({ code: 'cancelled' });
    expect(workers[0]?.ended).toBe(true);
    await expect(third).resolves.toHaveLength(1);
    expect(workers).toHaveLength(2);
  });

  it('stops while the model loads', async () => {
    const { runtime, workers } = setup((request) =>
      request.type === 'load' ? 'hang' : pages(1)(request),
    );
    const stop = new AbortController();
    const result = runtime.ocr(job({ signal: stop.signal }));
    await settle();
    stop.abort();
    await expect(result).rejects.toMatchObject({ code: 'cancelled' });
    expect(workers[0]?.ended).toBe(true);
  });

  it('refuses a job that was already cancelled', async () => {
    const { runtime, workers } = setup();
    await expect(runtime.ocr(job({ signal: AbortSignal.abort() }))).rejects.toMatchObject({
      code: 'cancelled',
    });
    expect(workers).toHaveLength(0);
  });

  it('cancels the job of a model that is deleted', async () => {
    const { runtime } = setup((request) => (request.type === 'page' ? 'hang' : pages(1)(request)));
    const result = runtime.ocr(job());
    await settle();
    runtime.unload('other');
    expect(runtime.loaded()).toBe('small');
    runtime.unload('small');
    await expect(result).rejects.toMatchObject({ code: 'cancelled' });
    expect(runtime.loaded()).toBeUndefined();
  });
});

describe('crashes', () => {
  it('marks the page and reads the rest on a new worker', async () => {
    const { runtime, workers } = setup((request) =>
      request.type === 'page' && request.number === 2 ? 'crash' : pages(3)(request),
    );
    const result = await runtime.ocr(job());
    expect(result.map(({ source }) => source)).toEqual(['ocr', 'failed', 'ocr']);
    expect(workers).toHaveLength(2);
  });

  it('gives up after two in a row', async () => {
    const { runtime, workers } = setup((request) =>
      request.type === 'page' ? { type: 'broken', message: 'trap' } : pages(9)(request),
    );
    await expect(runtime.ocr(job())).rejects.toMatchObject({ code: 'internal' });
    expect(workers).toHaveLength(2);
    expect(workers.every(({ ended }) => ended)).toBe(true);
  });

  it('tries a file again when the model died while opening it', async () => {
    let opened = 0;
    const { runtime } = setup((request) =>
      request.type === 'open' && opened++ === 0 ? 'crash' : pages(2)(request),
    );
    const result = await runtime.ocr(job());
    expect(result.map(({ source }) => source)).toEqual(['ocr', 'ocr']);
  });
});

describe('memory', () => {
  it('unloads after some time without a job', async () => {
    const { runtime, workers, turns } = setup();
    await runtime.ocr(job());
    await vi.advanceTimersByTimeAsync(900);
    await runtime.ocr(job());
    await vi.advanceTimersByTimeAsync(900);
    expect(workers[0]?.ended).toBe(false);
    expect(turns).toEqual({ taken: 1, ended: 0 });
    await vi.advanceTimersByTimeAsync(200);
    expect(workers[0]?.ended).toBe(true);
    expect(turns).toEqual({ taken: 1, ended: 1 });
  });

  it('makes room at once when another tab waits and nothing runs', async () => {
    const { runtime, workers, turns, want } = setup();
    await runtime.ocr(job());
    want();
    expect(workers[0]?.ended).toBe(true);
    expect(turns.ended).toBe(1);
  });

  it('finishes its job before it makes room, then waits for its next turn', async () => {
    const { runtime, workers, turns, want } = setup(pages(2));
    const first = runtime.ocr(job());
    const second = runtime.ocr(job());
    want();
    await first;
    await second;
    expect(workers).toHaveLength(2);
    expect(turns).toEqual({ taken: 2, ended: 1 });
  });

  it('cancels everything when it closes', async () => {
    const { runtime } = setup((request) => (request.type === 'page' ? 'hang' : pages(1)(request)));
    const jobs = [runtime.ocr(job()), runtime.ocr(job())];
    await settle();
    runtime.close();
    for (const result of jobs) await expect(result).rejects.toMatchObject({ code: 'cancelled' });
  });
});

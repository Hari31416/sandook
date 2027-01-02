import type { ModelFile } from '@sandook/ai/models';
import { SdkError } from '@sandook/sdk';
import type { Bytes, ContentStore, Staged } from '../files/content.js';
import type { Fetch } from '../plugins/download.js';

const ATTEMPTS = 2;
/** With nothing arriving for this long, the connection is taken to be gone. */
const STALL_MS = 30_000;

const broken = () =>
  new SdkError('network', 'The download stopped. Check your connection and try again.');

interface Options {
  fetch: Fetch;
  stage: ContentStore['stage'];
  signal: AbortSignal;
  onProgress(bytes: number): void;
}

async function attempt(
  file: ModelFile,
  { fetch, stage, signal, onProgress }: Options,
): Promise<Staged | undefined> {
  const stop = new AbortController();
  const onAbort = () => stop.abort();
  signal.throwIfAborted();
  signal.addEventListener('abort', onAbort);
  let stall = setTimeout(onAbort, STALL_MS);

  async function* chunks(body: ReadableStream<Bytes>): AsyncGenerator<Bytes> {
    const reader = body.getReader();
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read().catch(() => {
          throw broken();
        });
        if (done) return;
        clearTimeout(stall);
        stall = setTimeout(onAbort, STALL_MS);
        size += value.length;
        // Whatever this is, it is not the file. The hash will say so.
        if (size > file.bytes) return;
        onProgress(size);
        yield value;
      }
    } finally {
      // Also when the disk is full. The rest is not needed.
      void reader.cancel().catch(() => undefined);
    }
  }

  try {
    const response = await fetch(file.url, {
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      signal: stop.signal,
    }).catch(() => {
      throw broken();
    });
    if (!response.ok || !response.body) {
      throw new SdkError('network', `The server answered ${response.status}.`);
    }
    const staged = await stage(chunks(response.body as ReadableStream<Bytes>));
    if (staged.hash === file.sha256) return staged;
    await staged.discard();
    return undefined;
  } finally {
    clearTimeout(stall);
    signal.removeEventListener('abort', onAbort);
  }
}

/** The file, checked but not yet part of the store. One that arrives broken is fetched once more. */
export async function fetchModelFile(file: ModelFile, options: Options): Promise<Staged> {
  for (let tries = 0; tries < ATTEMPTS; tries++) {
    const staged = await attempt(file, options);
    if (staged) return staged;
  }
  throw new SdkError('network', 'The download arrived damaged. Try again later.');
}

// Loaded with import() for the first job, so the shell does not download model code before that.
// Packages that import this one need the types of `?url` too.
// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="../assets.d.ts" />
import liteparseUrl from '@llamaindex/liteparse-wasm/liteparse_wasm_bg.wasm?url';
import tesseractUrl from 'tesseract.js-core/tesseract-core-simd-lstm.wasm?url';
import { SdkError } from '@sandook/sdk';
import type { Setup } from '../protocol.js';
import type { ModelWorker } from '../runtime.js';
import workerUrl from './worker.ts?worker&url';

/** Under an address that works without a network. */
async function keep(url: string): Promise<string> {
  const response = await fetch(url).catch(() => undefined);
  const type = response?.headers.get('content-type') ?? '';
  // A server may answer with its start page when a file is gone.
  if (!response?.ok || type.startsWith('text/html')) {
    throw new SdkError(
      'network',
      'The part of Sandook that reads text could not be loaded. Check your connection and try again.',
    );
  }
  return URL.createObjectURL(await response.blob());
}

let code: Promise<{ worker: string; setup: Setup }> | undefined;

/**
 * Fetches the code, and keeps it for as long as the page is open. Workers come and go, and the host
 * makes the browser check its cached files with the server, which fails offline.
 */
export function prepare() {
  code ??= (async () => {
    // The dev server gives a worker that imports its modules from addresses of its own.
    const worker = import.meta.env.DEV ? workerUrl : keep(workerUrl);
    const [script, liteparse, tesseract] = await Promise.all([
      worker,
      keep(liteparseUrl),
      keep(tesseractUrl),
    ]);
    return { worker: script, setup: { type: 'setup' as const, liteparse, tesseract } };
  })().catch((error: unknown) => {
    code = undefined;
    throw error;
  });
  return code;
}

export async function spawn(): Promise<ModelWorker> {
  const { worker: script, setup } = await prepare();
  const worker = new Worker(script, { type: 'module', name: 'sandook-ocr' });
  worker.postMessage(setup);
  return worker;
}

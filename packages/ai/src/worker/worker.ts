import type { Reply, Request, Setup } from '../protocol.js';
import { createReader, openFile, Unreadable, type OpenFile, type Reader } from './reader.js';

const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<Request | Setup>) => void) | null;
  postMessage(message: Reply): void;
};

let setup: Setup | undefined;
let reader: Reader | undefined;
let file: OpenFile | undefined;

async function answer(request: Request): Promise<Reply> {
  if (request.type === 'load') {
    if (!setup) throw new Error('not set up');
    reader = await createReader(request.model, request.files, setup);
    return { type: 'loaded' };
  }
  if (!reader) throw new Error('no model is loaded');
  if (request.type === 'open') {
    file = await openFile(request.file);
    return { type: 'opened', pages: file.pages };
  }
  if (!file) throw new Error('no file is open');
  try {
    return { type: 'page', page: await reader.read(file, request.number) };
  } catch (error) {
    // After a trap or a failed allocation the WASM memory cannot be trusted.
    if (error instanceof WebAssembly.RuntimeError || error instanceof RangeError) throw error;
    console.error(error);
    return { type: 'page', page: { markdown: '', source: 'failed' } };
  }
}

scope.onmessage = ({ data }) => {
  if (data.type === 'setup') {
    setup = data;
    return;
  }
  answer(data).then(
    (reply) => scope.postMessage(reply),
    (error: unknown) =>
      scope.postMessage(
        error instanceof Unreadable
          ? { type: 'unreadable', message: error.message }
          : { type: 'broken', message: String(error) },
      ),
  );
};

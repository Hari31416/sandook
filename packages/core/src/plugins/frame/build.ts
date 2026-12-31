// Node only: bundles the frame document. Used by the dev server, the app build and the tests.
import { rolldown } from 'rolldown';

async function bundle(file: string, define: Record<string, string> = {}): Promise<string> {
  const input = decodeURIComponent(new URL(file, import.meta.url).pathname);
  const built = await rolldown({ input, platform: 'browser', transform: { define } });
  try {
    const { output } = await built.generate({ format: 'iife', minify: true });
    return output[0].code;
  } finally {
    await built.close();
  }
}

/** The body of `frame.html`. Send it with `FRAME_HEADERS`. */
export async function buildFrameDocument(): Promise<string> {
  const worker = await bundle('./worker.ts');
  const script = await bundle('./bootstrap.ts', { __WORKER_SOURCE__: JSON.stringify(worker) });
  const inline = script.replace(/<\/(script)/gi, '<\\/$1');
  return `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;height:100%}body>div{height:100%}</style><body><script>${inline}</script></body>`;
}

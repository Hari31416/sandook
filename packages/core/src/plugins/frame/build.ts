// Node only: everything a deployment serves for plugins. Used by the dev server, the app build and
// the tests.
import { rolldown } from 'rolldown';
import {
  FRAME_HEADERS,
  FRAME_PATH,
  hostHeaders,
  PROBE_CONTROL_HEADERS,
  PROBE_CONTROL_PATH,
  PROBE_HEADERS,
  PROBE_PATH,
  PROBE_TARGET_HEADERS,
  PROBE_TARGET_PATH,
} from '../headers.js';
import { PROBE_DOCUMENT } from './probe-document.js';

/** One classic script from a module and its imports. `input` is a file path. */
export async function bundle(input: string, define: Record<string, string> = {}): Promise<string> {
  const built = await rolldown({
    input,
    platform: 'browser',
    transform: { define },
    // A bundle with a missing module would only fail later, inside the browser.
    onLog: (level, log) => {
      if (level === 'warn') throw new Error(log.message);
    },
  });
  try {
    const { output } = await built.generate({ format: 'iife', minify: true });
    return output[0].code;
  } finally {
    await built.close();
  }
}

const source = (file: string) => decodeURIComponent(new URL(file, import.meta.url).pathname);

async function frameDocument(): Promise<string> {
  const worker = await bundle(source('./worker.ts'));
  const script = await bundle(source('./bootstrap.ts'), {
    __WORKER_SOURCE__: JSON.stringify(worker),
  });
  const inline = script.replace(/<\/(script)/gi, '<\\/$1');
  return `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;height:100%}body>div{height:100%}</style><body><script>${inline}</script></body>`;
}

export interface ServedFile {
  /** The URL path. */
  path: string;
  /** Where a static host keeps it. */
  file: string;
  headers: Record<string, string>;
  body: string;
}

export interface FrameFiles {
  /** The URL path of the frame document, which `createPlugins` needs as part of `frameUrl`. */
  framePath: string;
  files: ServedFile[];
  /** For the host page, when the frame is on the same origin. */
  hostHeaders: Record<string, string>;
}

export async function buildFrameFiles(): Promise<FrameFiles> {
  const documents = [
    { path: FRAME_PATH, headers: FRAME_HEADERS, body: await frameDocument() },
    { path: PROBE_PATH, headers: PROBE_HEADERS, body: PROBE_DOCUMENT },
    { path: PROBE_CONTROL_PATH, headers: PROBE_CONTROL_HEADERS, body: PROBE_DOCUMENT },
  ];
  // Bodies and headers both, because a cached copy keeps its headers.
  const bytes = new TextEncoder().encode(JSON.stringify(documents));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)).slice(0, 8);
  const hash = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
  const files = [
    ...documents.map((document) => ({
      ...document,
      path: `${document.path}-${hash}`,
      file: `${document.path.slice(1)}-${hash}.html`,
    })),
    {
      path: PROBE_TARGET_PATH,
      file: PROBE_TARGET_PATH.slice(1),
      headers: PROBE_TARGET_HEADERS,
      body: 'ok',
    },
  ];
  return { framePath: `${FRAME_PATH}-${hash}`, files, hostHeaders: hostHeaders() };
}

/**
 * A Cloudflare `_headers` file. Headers from every matching rule are joined, so each document first
 * drops what the rule for all paths gave it.
 */
export function headersFile({ files, hostHeaders }: FrameFiles): string {
  const lines = (headers: Record<string, string>) =>
    Object.entries(headers).map(([name, value]) => `  ${name}: ${value}`);
  const rules = files.map(({ path, headers }) => {
    const names = new Set([...Object.keys(hostHeaders), ...Object.keys(headers)]);
    return [path, ...[...names].map((name) => `  ! ${name}`), ...lines(headers)];
  });
  return (
    [['/*', ...lines(hostHeaders)], ...rules].map((rule) => rule.join('\n')).join('\n\n') + '\n'
  );
}

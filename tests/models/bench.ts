// Builds the bench page as the shell is built, and serves it with the shell's headers.
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { build } from 'vite';
import { hostHeaders } from '../../packages/core/src/plugins/headers.js';
import { chrome } from '../plugins/chrome.js';
import { modelFiles } from './cache.js';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.wasm': 'application/wasm',
};

export async function bench() {
  const out = await mkdtemp(join(tmpdir(), 'sandook-models-'));
  const [files] = await Promise.all([
    modelFiles(),
    build({
      configFile: false,
      root: decodeURIComponent(new URL('./page', import.meta.url).pathname),
      logLevel: 'error',
      worker: { format: 'es' },
      build: { outDir: out, emptyOutDir: true, target: 'es2022' },
    }),
  ]);

  async function body(path: string): Promise<Buffer | undefined> {
    if (path.startsWith('/models/')) return files.get(path.slice('/models/'.length));
    const file = path.startsWith('/fixtures/')
      ? new URL(`.${path}`, import.meta.url)
      : join(out, path === '/' ? 'index.html' : path);
    return readFile(file).catch(() => undefined);
  }
  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url ?? '/', 'http://localhost');
    void body(pathname).then((found) => {
      const type = TYPES[extname(pathname === '/' ? 'index.html' : pathname)];
      response
        .writeHead(found ? 200 : 404, { ...hostHeaders(), ...(type && { 'Content-Type': type }) })
        .end(found);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, 'localhost', resolve));
  const own = await chrome();
  const page = await own.context.newPage();
  await page.goto(`http://localhost:${(server.address() as AddressInfo).port}/`);
  await page.waitForFunction(() => window.read);

  return {
    page,
    read: (model: string, parts: string[], fixture: string) =>
      page.evaluate(([m, p, f]) => window.read(m, p, f), [model, parts, fixture] as const),
    async close() {
      await own.close();
      server.closeAllConnections();
      server.close();
      await rm(out, { recursive: true, force: true });
    },
  };
}

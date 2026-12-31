// The built shell and a plugin author's server, each on `vite preview` with a port of its own.
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { preview, type PreviewServer } from 'vite';
import { inject } from 'vitest';
import { PLUGIN, SHELL } from './paths.js';

async function serve(root: string, outDir: string) {
  const server: PreviewServer = await preview({
    root,
    logLevel: 'silent',
    build: { outDir },
    preview: { port: 0, host: 'localhost' },
  });
  const address = server.httpServer.address();
  if (!address || typeof address === 'string') throw new Error('no port');
  return { origin: `http://localhost:${address.port}`, close: () => server.close() };
}

/** The production build, with the headers its own config sends. */
export const shellServer = () => serve(SHELL, inject('shellDist'));

export interface Edit {
  manifest?: object;
  ui?: (code: string) => string;
}

/** Serves copies of the example's build, with the example's own serving setup. */
export async function authorServer() {
  const root = await mkdtemp(join(tmpdir(), 'sandook-e2e-author-'));
  const server = await serve(PLUGIN, root);

  /** Writes a build to a folder, replacing what was there, and returns its manifest URL. */
  async function publish(folder: string, edit: Edit = {}): Promise<string> {
    const target = join(root, folder);
    await mkdir(target, { recursive: true });
    await cp(inject('pluginDist'), target, { recursive: true });
    const manifest = join(target, 'manifest.json');
    const json = JSON.parse(await readFile(manifest, 'utf8')) as object;
    await writeFile(manifest, JSON.stringify({ ...json, ...edit.manifest }));
    if (edit.ui) {
      const ui = join(target, 'ui.js');
      await writeFile(ui, edit.ui(await readFile(ui, 'utf8')));
    }
    return `${server.origin}/${folder}/manifest.json`;
  }

  return {
    publish,
    origin: server.origin,
    async close() {
      await server.close();
      await rm(root, { recursive: true, force: true });
    },
  };
}

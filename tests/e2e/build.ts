// Builds the shell and the example plugin once, as they ship, into temporary folders.
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { TestProject } from 'vitest/node';
import { PLUGIN, SHELL } from './paths.js';

declare module 'vitest' {
  interface ProvidedContext {
    shellDist: string;
    pluginDist: string;
  }
}

export default async function setup(project: TestProject) {
  const out = await mkdtemp(join(tmpdir(), 'sandook-e2e-build-'));
  const build = (cwd: string, outDir: string) =>
    promisify(execFile)('pnpm', ['exec', 'vite', 'build', '--outDir', outDir, '--emptyOutDir'], {
      cwd,
      // Vitest's own NODE_ENV would give a development build.
      env: { ...process.env, NODE_ENV: 'production' },
    });
  await Promise.all([build(SHELL, join(out, 'shell')), build(PLUGIN, join(out, 'plugin'))]);
  project.provide('shellDist', join(out, 'shell'));
  project.provide('pluginDist', join(out, 'plugin'));
  return () => rm(out, { recursive: true, force: true });
}

import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import { sandookFrame } from './sandook-frame';

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const virtualId = 'virtual:sandook-dev-boot';
const resolvedVirtualId = `\0${virtualId}`;

/**
 * Guarantees `@sandook/core/testing` and `src/dev/` are only ever resolved
 * during `vite` dev server runs, never during a production build.
 */
function devBootPlugin(): Plugin {
  let isServe = false;
  return {
    name: 'sandook-dev-boot',
    configResolved(config) {
      isServe = config.command === 'serve' && config.mode !== 'production';
    },
    resolveId(id) {
      if (id === virtualId) return resolvedVirtualId;
      return undefined;
    },
    load(id) {
      if (id !== resolvedVirtualId) return undefined;
      if (isServe) {
        const fakeBootPath = path.resolve(rootDir, 'src/dev/fake-boot.ts').replace(/\\/g, '/');
        return `export { createDevBoot } from ${JSON.stringify(fakeBootPath)};`;
      }
      return 'export const createDevBoot = undefined;';
    },
  };
}

export default defineConfig({
  plugins: [devBootPlugin(), sandookFrame(), react(), tailwindcss()],
  server: {
    port: 5173,
    strictPort: false,
  },
  // The OCR worker loads its own modules.
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
  },
});

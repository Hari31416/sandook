import { defineConfig } from 'vite';

// The bundle format of a plugin: each entry is one classic script that sets `sandookPlugin`, and
// `public/manifest.json` is copied beside it.
export default defineConfig({
  build: {
    lib: {
      entry: 'src/ui.ts',
      formats: ['iife'],
      name: 'sandookPlugin',
      fileName: () => 'ui.js',
    },
  },
  preview: {
    port: 4180,
    // The app fetches the files from its own origin, so any origin has to be allowed.
    cors: true,
  },
});

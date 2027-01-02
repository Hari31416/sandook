// The real OCR models in the installed Chrome. Run with `make test-models`. The first run downloads
// about 60 MB into `.cache/models`.
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    root: decodeURIComponent(new URL('.', import.meta.url).pathname),
    include: ['**/*.models.ts'],
    // Each file has a browser of its own. At most 6 cores in all.
    maxWorkers: 3,
    testTimeout: 60_000,
    hookTimeout: 180_000,
  },
});

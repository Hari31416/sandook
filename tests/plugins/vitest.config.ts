// Browser tests. Run with `make test-browser`; they are not part of `make check`.
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    root: decodeURIComponent(new URL('.', import.meta.url).pathname),
    include: ['**/*.browser.ts'],
    testTimeout: 60_000,
    hookTimeout: 120_000,
  },
});

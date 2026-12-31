// End-to-end tests of the built shell. Run with `make test-e2e`; they are not part of `make check`.
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    root: decodeURIComponent(new URL('.', import.meta.url).pathname),
    include: ['**/*.e2e.ts'],
    globalSetup: ['./build.ts'],
    // Each file has a browser of its own.
    maxWorkers: 4,
    testTimeout: 90_000,
    hookTimeout: 60_000,
    expect: { poll: { timeout: 15_000 } },
  },
});

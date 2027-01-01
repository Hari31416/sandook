import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['{apps,packages,plugins}/*/{src,test}/**/*.test.{ts,tsx}', 'tests/**/*.test.ts'],
    // Checks and tests use at most 6 cores, so the computer stays usable.
    maxWorkers: 6,
    // The simulations take seconds, and longer when the browser tests run beside them.
    testTimeout: 30_000,
  },
});

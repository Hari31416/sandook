import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['{apps,packages,plugins}/*/{src,test}/**/*.test.{ts,tsx}', 'tests/**/*.test.ts'],
    // The simulations take seconds, and longer when the browser tests run beside them.
    testTimeout: 30_000,
  },
});

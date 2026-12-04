import { defineConfig } from 'vitest/config';

/** `npm run bench`: timing runs only, never part of `npm test` / coverage. */
export default defineConfig({
  test: {
    include: ['tests/bench/**/*.perf.ts'],
    environment: 'node',
    testTimeout: 600_000,
  },
});

import { defineConfig } from 'vitest/config';

/** `npm run smoke:ai`: the full Phase 1D.1 AI smoke matrix (84 + 12 matches). Not balance evidence. */
export default defineConfig({
  test: {
    include: ['tests/smoke/**/*.smoke.ts'],
    environment: 'node',
    testTimeout: 1_800_000,
  },
});

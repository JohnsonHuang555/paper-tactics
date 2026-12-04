import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    coverage: {
      provider: 'v8',
      include: ['src/game/**/*.ts'],
      // Type-only modules contain no executable code.
      exclude: [
        'src/game/domain/action.ts',
        'src/game/domain/event.ts',
        'src/game/domain/result.ts',
        'src/game/domain/game-state.ts',
      ],
      reporter: ['text', 'json-summary', 'html'],
      thresholds: { lines: 90, statements: 90, functions: 90, branches: 85 },
    },
  },
});

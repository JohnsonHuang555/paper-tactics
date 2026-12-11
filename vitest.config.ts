import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    coverage: {
      provider: 'v8',
      // Engine + the runtime / stores / Phase 3B UI model (pure TS, unit-tested). React / Next /
      // browser glue (src/app, src/features/**/browser, src/features/**/dev, ui components) is
      // verified by the production build and the browser acceptance, not by unit coverage.
      include: [
        'src/game/**/*.ts',
        'src/features/**/runtime/**/*.ts',
        'src/features/**/store/**/*.ts',
        'src/features/**/ui/model/**/*.ts',
      ],
      // Type-only modules contain no executable code.
      exclude: [
        'src/game/domain/action.ts',
        'src/game/domain/card.ts',
        'src/game/domain/result.ts',
        'src/game/domain/game-state.ts',
        'src/features/match/runtime/runtime-types.ts',
      ],
      reporter: ['text', 'json-summary', 'html'],
      thresholds: {
        lines: 90,
        statements: 90,
        functions: 90,
        branches: 85,
        // the runtime is held to the same bar on its own (not averaged into the engine)
        'src/features/**': { lines: 90, statements: 90, functions: 90, branches: 85 },
      },
    },
  },
});

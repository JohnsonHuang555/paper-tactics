import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import tseslint from 'typescript-eslint';

const engineRestrictedGlobals = [
  'window',
  'document',
  'navigator',
  'localStorage',
  'sessionStorage',
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'process',
  'require',
  'Buffer',
  'global',
  'globalThis',
  'setTimeout',
  'setInterval',
  'setImmediate',
  'performance',
  'crypto',
  'Date',
  'structuredClone',
].map((name) => ({
  name,
  message: 'The game engine must be platform-independent and deterministic.',
}));

export default tseslint.config(
  {
    ignores: [
      'node_modules/**',
      'coverage/**',
      'scripts/analysis/**',
      'scripts/reports/**',
      'docs/**',
      'fixtures/**',
      'reports/**',
      // Phase 2 design prototype (not product code; typechecked by design/prototype/tsconfig.json)
      'design/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
    },
  },
  {
    files: ['src/game/**/*.ts'],
    rules: {
      'no-restricted-globals': ['error', ...engineRestrictedGlobals],
      'no-restricted-properties': [
        'error',
        { object: 'Math', property: 'random', message: 'Inject RNG instead.' },
        { object: 'Date', property: 'now', message: 'Inject time instead.' },
        { object: 'crypto', property: 'randomUUID', message: 'Inject ids instead.' },
      ],
      'no-restricted-imports': [
        'error',
        {
          // `paths` match exact module specifiers (so '../board/path' is fine, 'path' is not).
          paths: ['fs', 'path', 'os', 'crypto', 'child_process', 'http', 'https', 'net'].map(
            (name) => ({ name, message: 'No Node.js APIs in the engine.' }),
          ),
          patterns: [
            { group: ['node:*'], message: 'No Node.js APIs in the engine.' },
            {
              group: ['react', 'react/*', 'react-dom', 'next', 'next/*', 'zustand', '@supabase/*'],
              message: 'Engine must stay UI/DB independent.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['**/*.js'],
    ...tseslint.configs.disableTypeChecked,
  },
  prettier,
);

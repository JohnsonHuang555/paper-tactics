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
      // Next.js build output / generated types
      '.next/**',
      'next-env.d.ts',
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
    // Phase 3A web app (DOM + JSX): typed linting through tsconfig.web.json.
    files: [
      'next.config.ts',
      'src/app/**/*.{ts,tsx}',
      'src/features/**/browser/**/*.ts',
      'src/features/**/dev/**/*.tsx',
      'src/features/**/ui/**/*.{ts,tsx}',
    ],
    languageOptions: {
      parserOptions: {
        projectService: false,
        project: './tsconfig.web.json',
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    // Phase 3A runtime + stores: platform-free like the engine (time / entropy are injected),
    // and never React / Next / DOM (so they run in tests, workers and a future server host).
    files: [
      'src/features/**/runtime/**/*.ts',
      'src/features/**/store/**/*.ts',
      'src/features/**/ui/model/**/*.ts',
    ],
    rules: {
      'no-restricted-globals': ['error', ...engineRestrictedGlobals],
      'no-restricted-properties': [
        'error',
        { object: 'Math', property: 'random', message: 'Inject entropy instead.' },
        { object: 'Date', property: 'now', message: 'Inject time instead.' },
      ],
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['node:*'], message: 'No Node.js APIs in the runtime.' },
            {
              group: ['react', 'react/*', 'react-dom', 'next', 'next/*', '@supabase/*'],
              message: 'The runtime / stores stay UI-framework independent.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['**/*.js', '**/*.mjs'],
    ...tseslint.configs.disableTypeChecked,
  },
  prettier,
);

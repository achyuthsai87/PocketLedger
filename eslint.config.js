import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import globals from 'globals';

export default tseslint.config(
  { ignores: ['public/paddle-ocr', 'dist', 'dev-dist', '.update-test', 'node_modules', 'playwright-report', 'test-results'] },
  js.configs.recommended,
  { files: ['**/*.{js,mjs}'], languageOptions: { globals: { ...globals.node } } },
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    plugins: { 'react-hooks': reactHooks, 'react-refresh': reactRefresh },
    rules: {
      ...reactHooks.configs.recommended.rules,
      // Providers and their hooks share modules on purpose; this rule only affects dev hot-reload.
      'react-refresh/only-export-components': 'off',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
  {
    // Architecture boundary: the finance domain is pure TypeScript.
    files: ['src/domain/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [
          { group: ['react', 'react-*', 'react/*', 'motion', 'motion/*', 'recharts'], message: 'The domain layer must not import UI code.' },
          { group: ['dexie', 'dexie-*', '@/data/*', '@/components/*', '@/features/*', '@/app/*'], message: 'The domain layer must not depend on persistence or UI.' },
        ],
      }],
    },
  },
  {
    // UI must use domain functions for money maths, never re-derive balances itself.
    files: ['src/features/**/*.tsx', 'src/components/**/*.tsx'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [{ group: ['dexie'], message: 'UI talks to data through src/data repositories and hooks.' }] }],
    },
  },
);

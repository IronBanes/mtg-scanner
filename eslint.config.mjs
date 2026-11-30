// ESLint for a no-build PWA: app.js and insights.js are classic browser scripts that share
// top-level names (insights.js uses app.js's helpers), so cross-file names are checked by
// `npm run typecheck` (tsc sees both files as one global scope), not by no-undef here.
import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['node_modules/', 'bench/'] },
  js.configs.recommended,
  {
    files: ['app.js', 'insights.js'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'script',
      globals: { ...globals.browser, Tesseract: 'readonly' },
    },
    rules: {
      'no-undef': 'off', // names shared across the two scripts: tsc checks them
      // top-level functions are used by the other script, the tests or the console (window.__mtg);
      // `const { app, v, ...rest } = x` drops keys on purpose
      'no-unused-vars': ['error', { vars: 'local', args: 'none', caughtErrors: 'none', ignoreRestSiblings: true }],
      'no-empty': ['error', { allowEmptyCatch: true }],
      // a top-level function may share a name with a rarely used window property (status)
      'no-redeclare': ['error', { builtinGlobals: false }],
    },
  },
  {
    files: ['sw.js'],
    languageOptions: { ecmaVersion: 2023, sourceType: 'script', globals: { ...globals.serviceworker } },
    rules: { 'no-unused-vars': ['error', { vars: 'local', args: 'none', caughtErrors: 'none' }] },
  },
  {
    files: ['tests/**/*.cjs', 'eslint.config.mjs'],
    languageOptions: { ecmaVersion: 2023, globals: { ...globals.node } },
    rules: { 'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none' }] },
  },
];

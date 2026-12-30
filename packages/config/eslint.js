// @ts-check
import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import { fileURLToPath } from 'node:url';
import tseslint from 'typescript-eslint';
import noLiteralUiText from './rules/no-literal-ui-text.js';

/** Root of the monorepo, where ESLint runs; the project service resolves each file's tsconfig from here. */
const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** Commercial and hosted-edition code lives in a private repository (CLAUDE.md, invariant 4). */
const PRIVATE_CODE = {
  group: [
    '**/ee',
    '**/ee/**',
    '@openeduro/ee',
    '@openeduro/ee-*',
    '@openeduro/cloud',
    '@openeduro/cloud-*',
  ],
  message:
    'The open-source core must not import commercial or hosted-edition code (CLAUDE.md, invariant 4).',
};

/** Modules are framework-agnostic (CLAUDE.md, invariant 1). */
const NEXT_JS = {
  group: ['next', 'next/*'],
  message:
    'Modules must not import Next.js; keep them framework-agnostic (CLAUDE.md, invariant 1).',
};

export default defineConfig(
  globalIgnores([
    '**/.next/',
    '**/dist/',
    '**/.turbo/',
    '**/coverage/',
    '**/playwright-report/',
    '**/test-results/',
    '**/next-env.d.ts',
    'docs/',
    // Planted failures that the config's own tests lint on purpose.
    'packages/config/test/fixtures/',
  ]),
  js.configs.recommended,
  tseslint.configs.strict,
  {
    languageOptions: { globals: { ...globals.node } },
    rules: { 'no-restricted-imports': ['error', { patterns: [PRIVATE_CODE] }] },
  },
  {
    files: ['modules/**'],
    rules: { 'no-restricted-imports': ['error', { patterns: [PRIVATE_CODE, NEXT_JS] }] },
  },
  {
    // Type-aware: a promise nobody awaits fails silently, e.g. a usage gate that never runs before the creation
    // (ADR 0018). Every TypeScript file belongs to a package's tsconfig, so the project service finds its types.
    files: ['**/*.ts', '**/*.tsx'],
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: REPO_ROOT } },
    rules: { '@typescript-eslint/no-floating-promises': 'error' },
  },
  {
    files: ['apps/web/**/*.tsx'],
    languageOptions: { globals: { ...globals.browser } },
  },
  {
    // User interface code: every user-facing text goes through i18n (CLAUDE.md, invariant 7).
    files: [
      'apps/web/**/*.tsx',
      'modules/**/*.tsx',
      'packages/theme-sdk/**/*.tsx',
      'packages/ui/**/*.tsx',
    ],
    ignores: ['**/e2e/**', '**/*.test.tsx', '**/*.spec.tsx'],
    plugins: { openeduro: { rules: { 'no-literal-ui-text': noLiteralUiText } } },
    rules: { 'openeduro/no-literal-ui-text': 'error' },
  },
);

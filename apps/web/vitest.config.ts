import { vitestDefaults } from '@openeduro/config/vitest';
import { defineConfig } from 'vitest/config';

// Unit tests for the app's pure helpers; screens are covered by the Playwright specs in e2e/. Next.js compiles JSX
// itself (`jsx: preserve` in tsconfig.json); a test that renders the page builder's blocks needs it compiled here.
export default defineConfig({
  oxc: { jsx: { runtime: 'automatic' } },
  test: { ...vitestDefaults.test, include: ['lib/**/*.test.ts', 'page-builder/**/*.test.ts'] },
});

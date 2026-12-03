import { vitestDefaults } from '@openeduro/config/vitest';
import { defineConfig } from 'vitest/config';

// Unit tests for the app's pure helpers; screens are covered by the Playwright specs in e2e/.
export default defineConfig({
  test: { ...vitestDefaults.test, include: ['lib/**/*.test.ts'] },
});

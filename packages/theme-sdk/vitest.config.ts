import { vitestDefaults } from '@openeduro/config/vitest';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  oxc: { jsx: { runtime: 'automatic' } },
  test: { ...vitestDefaults.test, include: ['src/**/*.test.ts'] },
});

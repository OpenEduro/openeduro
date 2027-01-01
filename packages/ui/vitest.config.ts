import { vitestDefaults } from '@openeduro/config/vitest';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    ...vitestDefaults.test,
    include: ['test/**/*.test.tsx', 'test/**/*.test.ts'],
    environment: 'jsdom',
    setupFiles: ['./test/setup.ts'],
  },
});

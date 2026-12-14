import { vitestDefaults } from '@openeduro/config/vitest';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Test files share one Postgres server and run cluster-wide migrations: run them one at a time.
  test: {
    ...vitestDefaults.test,
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});

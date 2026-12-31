import { vitestDefaults } from '@openeduro/config/vitest';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // The largest pages take well under a second here, but went past Vitest's 5 seconds on a busy CI machine.
  test: { ...vitestDefaults.test, testTimeout: 30_000 },
});

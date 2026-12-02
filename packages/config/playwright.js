// @ts-check
import { defineConfig, devices } from '@playwright/test';

/**
 * Shared Playwright setup for apps: tests in `./e2e`, run against a production build.
 * @param {{ port: number, startCommand: string }} options
 */
export function definePlaywrightConfig({ port, startCommand }) {
  const baseURL = `http://localhost:${port}`;
  const isCI = Boolean(process.env.CI);

  return defineConfig({
    testDir: './e2e',
    forbidOnly: isCI,
    retries: 0,
    reporter: isCI ? [['list'], ['html', { open: 'never' }]] : 'list',
    use: { baseURL, trace: 'retain-on-failure' },
    projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
    webServer: {
      command: startCommand,
      url: baseURL,
      reuseExistingServer: !isCI,
      timeout: 120_000,
    },
  });
}

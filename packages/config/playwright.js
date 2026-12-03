// @ts-check
import { defineConfig, devices } from '@playwright/test';

/** Specs that need an installation of their own live here (see `freshInstall`). */
const FRESH_INSTALL_SPECS = '**/fresh-install/**';

/**
 * The environment without unset variables, as Playwright's `webServer.env` expects.
 * @param {Record<string, string | undefined>} env
 * @returns {Record<string, string>}
 */
function definedEnv(env) {
  /** @type {Record<string, string>} */
  const defined = {};
  for (const [name, value] of Object.entries(env)) {
    if (value !== undefined) defined[name] = value;
  }
  return defined;
}

/**
 * Shared Playwright setup for apps: tests in `./e2e`, run against a production build. With `freshInstall`, the specs
 * in `e2e/fresh-install/` run against a second server with its own, empty database (e.g. onboarding, which only
 * works once per installation).
 * @param {{
 *   port: number,
 *   startCommand: string,
 *   freshInstall?: { port: number, startCommand: string, env: Record<string, string> },
 * }} options
 */
export function definePlaywrightConfig({ port, startCommand, freshInstall }) {
  const baseURL = `http://localhost:${port}`;
  const isCI = Boolean(process.env.CI);
  const server = (/** @type {string} */ command, /** @type {string} */ url) => ({
    command,
    url,
    reuseExistingServer: !isCI,
    timeout: 120_000,
  });
  const chrome = devices['Desktop Chrome'];
  const freshURL = freshInstall ? `http://localhost:${freshInstall.port}` : undefined;

  return defineConfig({
    testDir: './e2e',
    forbidOnly: isCI,
    retries: 0,
    reporter: isCI ? [['list'], ['html', { open: 'never' }]] : 'list',
    use: { baseURL, trace: 'retain-on-failure' },
    projects: [
      { name: 'chromium', testIgnore: FRESH_INSTALL_SPECS, use: { ...chrome } },
      ...(freshInstall && freshURL
        ? [
            {
              name: 'fresh-install',
              testMatch: FRESH_INSTALL_SPECS,
              use: { ...chrome, baseURL: freshURL },
            },
          ]
        : []),
    ],
    webServer: [
      server(startCommand, baseURL),
      ...(freshInstall && freshURL
        ? [
            {
              ...server(freshInstall.startCommand, freshURL),
              env: definedEnv({ ...process.env, ...freshInstall.env }),
            },
          ]
        : []),
    ],
  });
}

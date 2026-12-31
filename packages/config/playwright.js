// @ts-check
import { defineConfig, devices } from '@playwright/test';

/** Specs that need an installation of their own live here (see `freshInstall`). */
const FRESH_INSTALL_SPECS = '**/fresh-install/**';
/** Of those, what must finish before the other specs create the installation's platform: it closes sign-up (ADR 0047). */
const BEFORE_PLATFORM_SPECS = '**/fresh-install/sign-up.spec.ts';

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

/** What the worker prints once its job queues run (apps/worker). */
const WORKER_READY = /Worker running/;

/**
 * Shared Playwright setup for apps: tests in `./e2e`, run against a production build and, with `workerCommand`, a
 * worker on its database for what the jobs do (e.g. emails). With `freshInstall`, the specs in `e2e/fresh-install/`
 * run against a second server with its own, empty database (e.g. onboarding, which only works once per installation),
 * and optionally a worker on that database.
 * `extraServers` start before the tests too, e.g. a stub of an outside API; each is ready once its `url` answers.
 * @param {{
 *   port: number,
 *   startCommand: string,
 *   workerCommand?: string,
 *   freshInstall?: {
 *     port: number,
 *     startCommand: string,
 *     workerCommand?: string,
 *     env: Record<string, string>,
 *   },
 *   extraServers?: { command: string, url: string }[],
 * }} options
 */
export function definePlaywrightConfig({
  port,
  startCommand,
  workerCommand,
  freshInstall,
  extraServers = [],
}) {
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
  /** No URL to check: started for every run and ready once it says so. */
  const worker = (/** @type {string} */ command, /** @type {Record<string, string>} */ env) => ({
    command,
    wait: { stdout: WORKER_READY },
    timeout: 120_000,
    env,
  });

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
              name: 'fresh-install-sign-up',
              testMatch: BEFORE_PLATFORM_SPECS,
              use: { ...chrome, baseURL: freshURL },
            },
            {
              name: 'fresh-install',
              testMatch: FRESH_INSTALL_SPECS,
              testIgnore: BEFORE_PLATFORM_SPECS,
              dependencies: ['fresh-install-sign-up'],
              use: { ...chrome, baseURL: freshURL },
            },
          ]
        : []),
    ],
    webServer: [
      server(startCommand, baseURL),
      ...(workerCommand ? [worker(workerCommand, definedEnv(process.env))] : []),
      ...(freshInstall && freshURL
        ? [
            {
              ...server(freshInstall.startCommand, freshURL),
              env: definedEnv({ ...process.env, ...freshInstall.env }),
            },
          ]
        : []),
      ...(freshInstall?.workerCommand
        ? [worker(freshInstall.workerCommand, definedEnv({ ...process.env, ...freshInstall.env }))]
        : []),
      ...extraServers.map((extra) => server(extra.command, extra.url)),
    ],
  });
}

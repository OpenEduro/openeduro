import { definePlaywrightConfig } from '@openeduro/config/playwright';

// `pnpm test:stripe` (scripts/stripe/test.sh, ADR 0045): the specs in `e2e-stripe` against Stripe itself in test mode.
const port = Number(process.env.STRIPE_TEST_PORT ?? 3500);
const config = definePlaywrightConfig({
  port,
  startCommand: `pnpm start --port ${port}`,
  workerCommand: 'pnpm --filter @openeduro/worker start',
});
const servers = [config.webServer ?? []].flat();

export default {
  ...config,
  testDir: './e2e-stripe',
  workers: 1,
  // A trace would keep the keys typed in the panel.
  use: { ...config.use, trace: 'off' as const },
  // Never a server that happens to run already: it may use other keys or another database.
  webServer: servers.map((server) => ({ ...server, reuseExistingServer: false })),
};

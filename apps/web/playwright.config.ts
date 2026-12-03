import { definePlaywrightConfig } from '@openeduro/config/playwright';

const port = Number(process.env.E2E_PORT ?? 3100);
const freshPort = Number(process.env.E2E_FRESH_PORT ?? 3101);
// Set by scripts/ci/local.sh: an empty database for the specs in e2e/fresh-install (ADR 0014).
const freshDatabaseUrl = process.env.E2E_FRESH_DATABASE_URL;

export default definePlaywrightConfig({
  port,
  startCommand: `pnpm start --port ${port}`,
  ...(freshDatabaseUrl
    ? {
        freshInstall: {
          port: freshPort,
          startCommand: `pnpm start --port ${freshPort}`,
          env: { DATABASE_URL: freshDatabaseUrl, BETTER_AUTH_URL: `http://localhost:${freshPort}` },
        },
      }
    : {}),
});

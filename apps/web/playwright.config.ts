import { definePlaywrightConfig } from '@openeduro/config/playwright';

const port = Number(process.env.E2E_PORT ?? 3100);
const freshPort = Number(process.env.E2E_FRESH_PORT ?? 3101);
// Bunny Stream's API for the video settings (e2e/stubs/bunny.ts); local.sh points BUNNY_STREAM_API_URL at it.
const bunnyPort = Number(process.env.E2E_BUNNY_PORT ?? 3102);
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
          // The owner's deletion notices are sent by a worker job (ADR 0017).
          workerCommand: 'pnpm --filter @openeduro/worker start',
          env: { DATABASE_URL: freshDatabaseUrl, BETTER_AUTH_URL: `http://localhost:${freshPort}` },
        },
      }
    : {}),
  extraServers: [
    { command: 'pnpm exec tsx e2e/stubs/bunny.ts', url: `http://localhost:${bunnyPort}/health` },
  ],
});

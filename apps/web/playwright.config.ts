import { definePlaywrightConfig } from '@openeduro/config/playwright';

const port = Number(process.env.E2E_PORT ?? 3100);
const freshPort = Number(process.env.E2E_FRESH_PORT ?? 3101);
// Bunny Stream's API for the video settings (e2e/stubs/bunny.ts); local.sh points BUNNY_STREAM_API_URL at it.
const bunnyPort = Number(process.env.E2E_BUNNY_PORT ?? 3102);
// Stripe's API for payments (e2e/stubs/stripe.ts); local.sh points STRIPE_API_URL at it, with test keys only.
const stripePort = Number(process.env.E2E_STRIPE_PORT ?? 3103);
// The invoicing services' APIs (e2e/stubs/invoicing.ts, ADR 0033); local.sh points FAKTUROWNIA_API_URL,
// INFAKT_API_URL and WFIRMA_API_URL at them.
const invoicingPorts = {
  fakturownia: Number(process.env.E2E_FAKTUROWNIA_PORT ?? 3104),
  infakt: Number(process.env.E2E_INFAKT_PORT ?? 3105),
  wfirma: Number(process.env.E2E_WFIRMA_PORT ?? 3106),
};
// Both mailing services' APIs (e2e/stubs/mailing.ts, ADR 0049); local.sh points MAILERLITE_API_URL and
// ACTIVECAMPAIGN_API_URL at it.
const mailingPort = Number(process.env.E2E_MAILING_PORT ?? 3107);
// Google and Zoom (e2e/stubs/calendars.ts, ADR 0059); local.sh points GOOGLE_CALENDAR_API_URL and ZOOM_API_URL here.
const calendarsPort = Number(process.env.E2E_CALENDARS_PORT ?? 3108);
// Set by scripts/ci/local.sh: an empty database for the specs in e2e/fresh-install (ADR 0014).
const freshDatabaseUrl = process.env.E2E_FRESH_DATABASE_URL;

// The worker sends what the jobs send, e.g. a student's welcome email (PLAN 2.3a).
const workerCommand = 'pnpm --filter @openeduro/worker start';

export default definePlaywrightConfig({
  port,
  startCommand: `pnpm start --port ${port}`,
  workerCommand,
  ...(freshDatabaseUrl
    ? {
        freshInstall: {
          port: freshPort,
          startCommand: `pnpm start --port ${freshPort}`,
          // The owner's deletion notices are sent by a worker job (ADR 0017).
          workerCommand,
          // Student areas live at `<address>.localhost:<port>` (ADR 0028); Chromium resolves *.localhost itself.
          env: {
            DATABASE_URL: freshDatabaseUrl,
            BETTER_AUTH_URL: `http://localhost:${freshPort}`,
            PLATFORM_DOMAIN: `localhost:${freshPort}`,
          },
        },
      }
    : {}),
  extraServers: [
    { command: 'pnpm exec tsx e2e/stubs/bunny.ts', url: `http://localhost:${bunnyPort}/health` },
    { command: 'pnpm exec tsx e2e/stubs/stripe.ts', url: `http://localhost:${stripePort}/health` },
    {
      command: 'pnpm exec tsx e2e/stubs/mailing.ts',
      url: `http://localhost:${mailingPort}/health`,
    },
    {
      command: 'pnpm exec tsx e2e/stubs/calendars.ts',
      url: `http://localhost:${calendarsPort}/health`,
    },
    ...Object.entries(invoicingPorts).map(([service, servicePort]) => ({
      command: `pnpm exec tsx e2e/stubs/invoicing.ts ${service}`,
      url: `http://localhost:${servicePort}/health`,
    })),
  ],
});

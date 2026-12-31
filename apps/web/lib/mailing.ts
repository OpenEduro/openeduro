import { mailingClientsFromEnv, type MailingDeps } from '@openeduro/mailing';
import { secretBoxFromEnv } from '@openeduro/platform';

// Kept on globalThis like the database: Next.js re-evaluates modules on hot reload.
const store = globalThis as typeof globalThis & { openeduroMailing?: MailingDeps };

/** ENCRYPTION_KEY's box and the mailing services' clients (ADR 0048), created on first use. */
export function getMailingDeps(): MailingDeps {
  store.openeduroMailing ??= { box: secretBoxFromEnv(), clients: mailingClientsFromEnv() };
  return store.openeduroMailing;
}

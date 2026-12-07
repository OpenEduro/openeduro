import { invoicingClientsFromEnv, type InvoicingDeps } from '@openeduro/invoicing';
import { secretBoxFromEnv } from '@openeduro/platform';

// Kept on globalThis like the database: Next.js re-evaluates modules on hot reload.
const store = globalThis as typeof globalThis & { openeduroInvoicing?: InvoicingDeps };

/**
 * What the invoicing module needs (ADR 0033): ENCRYPTION_KEY's box for the service's keys and the services' clients
 * (pointed at the e2e stubs by FAKTUROWNIA_API_URL, INFAKT_API_URL and WFIRMA_API_URL, on this machine only). Created
 * on first use.
 */
export function getInvoicingDeps(): InvoicingDeps {
  store.openeduroInvoicing ??= { box: secretBoxFromEnv(), clients: invoicingClientsFromEnv() };
  return store.openeduroInvoicing;
}

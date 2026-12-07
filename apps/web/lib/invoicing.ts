import { checkoutBillingOffer as offerOf } from '@openeduro/app';
import {
  invoicingClientsFromEnv,
  type BillingOffer,
  type InvoicingDeps,
} from '@openeduro/invoicing';
import { secretBoxFromEnv, type TenantContext } from '@openeduro/platform';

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

/**
 * What the checkout offers the platform's buyers: invoices, bills or nothing, and the VAT its prices include. Decided
 * by the invoicing module for the seller (`checkoutBillingOffer` of `@openeduro/app`).
 */
export async function checkoutBillingOffer(context: TenantContext): Promise<BillingOffer> {
  return offerOf(context);
}

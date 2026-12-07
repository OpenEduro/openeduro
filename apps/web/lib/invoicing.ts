import {
  getInvoicingSettings,
  invoicingClientsFromEnv,
  type InvoicingDeps,
} from '@openeduro/invoicing';
import { getSeller } from '@openeduro/organization';
import { secretBoxFromEnv, type TenantContext } from '@openeduro/platform';
import { billingOfferOf, type BillingOffer } from './billing-forms';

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

/** What the checkout offers the platform's buyers: invoices, bills or nothing, and the VAT its prices include. */
export async function checkoutBillingOffer(context: TenantContext): Promise<BillingOffer> {
  const seller = await getSeller(context);
  const { connection, defaultRate, rates } = await getInvoicingSettings(context);
  return billingOfferOf(seller, {
    connected: connection !== null,
    defaultRatePercent: rates.find((rate) => rate.code === defaultRate)?.percent ?? null,
  });
}

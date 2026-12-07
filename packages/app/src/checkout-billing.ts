import {
  billingOffer,
  saveOrderBilling,
  type BillingInput,
  type BillingOffer,
  type BillingSaveResult,
} from '@openeduro/invoicing';
import { getSeller } from '@openeduro/organization';
import type { TenantContext } from '@openeduro/platform';

/**
 * What the checkout's "Kupuję jako" offers on this platform (PLAN 3 invoicing, ADR 0033): invoices, bills or nothing,
 * and the VAT its prices include, as invoicing decides it for the organization's seller. The web reads it server-side.
 */
export async function checkoutBillingOffer(context: TenantContext): Promise<BillingOffer> {
  return billingOffer(context, await getSeller(context));
}

/**
 * Keeps the checkout's billing data with the order it just started, as invoicing decides it for the organization's
 * seller: nothing where no document is offered, a person only for an unregistered seller's bills (`person-only`).
 */
export async function saveCheckoutBilling(
  context: TenantContext,
  orderId: string,
  input: BillingInput,
): Promise<BillingSaveResult> {
  return saveOrderBilling(context, orderId, input, await getSeller(context));
}

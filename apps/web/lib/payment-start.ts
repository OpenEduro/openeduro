import { checkoutBillingOffer, type StartedSale } from '@openeduro/app';
import { withTenant } from '@openeduro/db';
import { BILLING_SCHEMA, type Billing } from '@openeduro/invoicing';
import { z } from 'zod';
import { billingErrors, billingPayload, type BillingErrors } from './billing-forms';
import { getOrm } from './db';
import { platformPublishableKey, stripeStubUrl } from './payments';

// What the cart's checkout and a meeting's payment page share on the server (ADR 0030, 0058).

/** What the browser needs to show Stripe's payment form for the started order. */
export interface PaymentStart {
  checkoutSessionId: string;
  clientSecret: string;
  publishableKey: string;
  /** The creator's connected account the payment runs on; null with the platform's own keys. */
  stripeAccount: string | null;
  /** What the order costs as the server priced it at the start (it may differ from an older quote). */
  total: number;
  currency: string;
  /** 1 for a payment at once; the number of monthly installments otherwise (the first is paid now). */
  installments: number;
  /** The e2e Stripe stub (only with a loopback STRIPE_API_URL): the page pays through it instead of Stripe.js. */
  stubUrl: string | null;
}

/** The started order as the browser pays for it; null when the platform has no key to show Stripe's form with. */
export function startedPayment(started: StartedSale, installments: number): PaymentStart | null {
  const publishableKey = started.publishableKey ?? platformPublishableKey();
  if (!publishableKey || !started.clientSecret) return null;
  return {
    checkoutSessionId: started.checkoutSessionId,
    clientSecret: started.clientSecret,
    publishableKey,
    stripeAccount: started.stripeAccount,
    total: started.total,
    currency: started.currency,
    installments,
    stubUrl: stripeStubUrl(),
  };
}

const TEXT = z.string().max(400);

/** "Kupuję jako" (PLAN 3 invoicing, ADR 0033): only where the checkout offers documents. */
export const BILLING_INPUT = z
  .object({
    kind: z.enum(['person', 'company']),
    wantsInvoice: z.boolean(),
    name: TEXT,
    taxId: TEXT,
    street: TEXT,
    postalCode: TEXT,
    city: TEXT,
  })
  .nullish();

/**
 * The buyer's billing data, checked like the form does against what the checkout offers now (bills to persons only for
 * an unregistered seller), then with the invoicing module's schema (ADR 0033). Where no document is offered any more
 * (e.g. the service was disconnected since the page opened), it is not asked for: none is kept.
 */
export async function checkedBilling(
  tenantId: string,
  values: z.infer<typeof BILLING_INPUT>,
): Promise<{ ok: true; billing: Billing | null } | { ok: false; errors: BillingErrors }> {
  if (!values) return { ok: true, billing: null };
  const { documents } = await withTenant(await getOrm(), tenantId, (em) =>
    checkoutBillingOffer({ em, tenantId }),
  );
  if (!documents) return { ok: true, billing: null };
  const errors = billingErrors(values, documents);
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, billing: BILLING_SCHEMA.parse(billingPayload(values)) };
}

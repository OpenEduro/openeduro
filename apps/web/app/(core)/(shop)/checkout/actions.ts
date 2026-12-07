'use server';

import { saleItems, saveCheckoutBilling, type CatalogRef } from '@openeduro/app';
import { withTenant } from '@openeduro/db';
import { BILLING_SCHEMA, type Billing } from '@openeduro/invoicing';
import { startCheckout } from '@openeduro/payments';
import {
  ProductError,
  confirmFreeClaim,
  grantFreeProduct,
  productSaleBySlug,
  requestFreeClaim,
} from '@openeduro/products';
import { getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { getBus } from '../../../../lib/bus';
import { clientOf, takeClaim } from '../../../../lib/claim-limit';
import { getMailer } from '../../../../lib/mailer';
import { z } from 'zod';
import { getAuth } from '../../../../lib/auth';
import {
  billingErrors,
  billingPayload,
  type BillingErrors,
  type BillingOffer,
} from '../../../../lib/billing-forms';
import { CART_KINDS, CART_MAX, type CartRef } from '../../../../lib/cart';
import {
  checkoutErrors,
  checkoutNotice,
  thankYouUrl,
  type CheckoutErrors,
  type CheckoutNotice,
} from '../../../../lib/checkout-forms';
import { getOrm } from '../../../../lib/db';
import { checkoutBillingOffer } from '../../../../lib/invoicing';
import { courseBySlug } from '../../../../lib/learning';
import { getPaymentDeps, platformPublishableKey, stripeStubUrl } from '../../../../lib/payments';
import { studentPlatform } from '../../../../lib/student-platform';

/** A line of the cart as the platform sells it now. */
export interface CartLine {
  kind: CartRef['kind'];
  id: string;
  title: string;
  amount: number;
  currency: string;
  installments: number | null;
}

export interface CartQuote {
  lines: CartLine[];
  /** Items the browser kept that are no longer for sale: the cart drops them. */
  unavailable: CartRef[];
}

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

export type CheckoutStart =
  | { ok: true; payment: PaymentStart }
  | { ok: false; fields: CheckoutErrors }
  /** The buyer's billing data (PLAN 3 invoicing, ADR 0033), field by field. */
  | { ok: false; billing: BillingErrors }
  | { ok: false; notice: CheckoutNotice };

// What the browser sends. Server actions are public endpoints: anything of another shape gets the generic failure.
const REFS = z.array(z.object({ kind: z.enum(CART_KINDS), id: z.string().max(64) })).max(CART_MAX);
const ADDRESS = z.string().max(200);
const BILLING_TEXT = z.string().max(400);
const VALUES = z.object({
  email: z.string().max(400),
  name: z.string().max(400),
  plan: z.enum(['once', 'installments']),
  waiver: z.boolean(),
  // "Kupuję jako" (PLAN 3 invoicing, ADR 0033): only where the checkout offers documents.
  billing: z
    .object({
      kind: z.enum(['person', 'company']),
      wantsInvoice: z.boolean(),
      name: BILLING_TEXT,
      taxId: BILLING_TEXT,
      street: BILLING_TEXT,
      postalCode: BILLING_TEXT,
      city: BILLING_TEXT,
    })
    .nullish(),
});

/** The platform the address serves, while it is open. */
async function openPlatform() {
  const area = await studentPlatform();
  return area.closed ? null : area;
}

/** The fewest installments every line allows, or null when one has none (ADR 0032). */
const cartInstallments = (lines: readonly { amount: number; installments: number | null }[]) => {
  // Free items ride along at 0: only the paid ones decide.
  const paid = lines.filter((line) => line.amount > 0);
  return paid.length > 0 && paid.every((line) => line.installments !== null)
    ? Math.min(...paid.map((line) => line.installments ?? 0))
    : null;
};

/** "Kup" links name an item by its address (`?add=course:<address>`); the cart keeps its id. */
export async function resolveCartAddAction(
  kind: unknown,
  address: unknown,
): Promise<CartRef | null> {
  const which = z.enum(CART_KINDS).safeParse(kind);
  const slug = ADDRESS.safeParse(address);
  const area = await openPlatform();
  if (!which.success || !slug.success || !area) return null;
  const tenantId = area.platform.id;
  return withTenant(await getOrm(), tenantId, async (em) => {
    if (which.data === 'course') {
      const course = await courseBySlug({ em, tenantId }, slug.data);
      if (!course) return null;
      // Only a course for sale goes into the cart.
      const cart = await saleItems({ em, tenantId }, [{ kind: 'course', id: course.id }]);
      return cart.items.length > 0 ? { kind: 'course', id: course.id } : null;
    }
    const product = await productSaleBySlug({ em, tenantId }, slug.data);
    return product?.forSale ? { kind: 'product', id: product.productId } : null;
  });
}

/** The cart at today's prices (ADR 0032): the browser kept ids only. */
export async function quoteCartAction(refs: unknown): Promise<CartQuote | null> {
  const input = REFS.safeParse(refs);
  const area = await openPlatform();
  if (!input.success || !area) return null;
  const tenantId = area.platform.id;
  const cart = await withTenant(await getOrm(), tenantId, (em) =>
    saleItems({ em, tenantId }, input.data as CatalogRef[]),
  );
  return {
    lines: cart.items.map((item) => ({
      kind: item.kind === 'product' ? 'product' : 'course',
      id: item.refId,
      title: item.title,
      amount: item.amount,
      currency: item.currency,
      installments: item.installments,
    })),
    unavailable: cart.unavailable,
  };
}

/**
 * "Dalej" on mockup Checkout (PLAN 3, ADR 0030, 0032): the cart is priced again here, never from the browser; the buyer
 * becomes a student of the platform the address serves (a new account, or their own), and payments start the order
 * with Stripe. Anyone may buy, so nothing here tells whether the email already had an account (ADR 0028).
 */
export async function startCheckoutAction(refs: unknown, values: unknown): Promise<CheckoutStart> {
  const cartRefs = REFS.safeParse(refs);
  const input = VALUES.safeParse(values);
  if (!cartRefs.success || !input.success) return { ok: false, notice: 'unexpected' };
  const area = await openPlatform();
  if (!area) return { ok: false, notice: 'notForSale' };
  const tenantId = area.platform.id;
  const orm = await getOrm();
  try {
    const cart = await withTenant(orm, tenantId, (em) =>
      saleItems({ em, tenantId }, cartRefs.data as CatalogRef[]),
    );
    if (cart.unavailable.length > 0) return { ok: false, notice: 'changed' };
    if (cart.items.length === 0) return { ok: false, notice: 'notForSale' };
    const allowed = cartInstallments(cart.items);
    const fields = checkoutErrors(input.data, { installments: allowed });
    if (Object.keys(fields).length > 0) return { ok: false, fields };
    // The buyer's billing data, checked like the form does, then with the invoicing module's schema (ADR 0033).
    let billing: Billing | null = null;
    if (input.data.billing) {
      const errors = billingErrors(input.data.billing, 'invoice');
      if (Object.keys(errors).length > 0) return { ok: false, billing: errors };
      const parsed = BILLING_SCHEMA.safeParse(billingPayload(input.data.billing));
      if (!parsed.success) return { ok: false, notice: 'unexpected' };
      billing = parsed.data;
    }

    const auth = getAuth();
    const email = input.data.email.trim().toLowerCase();
    const { userId } = await auth.ensureStudent(tenantId, email);
    const installments = input.data.plan === 'installments' ? (allowed ?? 1) : 1;
    const started = await withTenant(orm, tenantId, async (em) => {
      const order = await startCheckout({ em, tenantId }, getPaymentDeps(), {
        items: cart.items,
        buyer: { userId, email, name: input.data.name.trim() },
        installments,
        returnUrl: thankYouUrl(auth.studentAreaOrigin(area.platform)),
      });
      // Kept with the order it belongs to, in the same transaction: invoicing reads it once the order is paid.
      if (billing) await saveCheckoutBilling({ em, tenantId }, order.orderId, billing);
      return order;
    });
    const publishableKey = started.publishableKey ?? platformPublishableKey();
    if (!publishableKey || !started.clientSecret) return { ok: false, notice: 'notReady' };
    return {
      ok: true,
      payment: {
        checkoutSessionId: started.checkoutSessionId,
        clientSecret: started.clientSecret,
        publishableKey,
        stripeAccount: started.stripeAccount,
        total: started.total,
        currency: started.currency,
        installments,
        stubUrl: stripeStubUrl(),
      },
    };
  } catch (error) {
    const notice = checkoutNotice(error);
    if (notice === 'unexpected') {
      // The kind only: the request held the buyer's details (invariant 11).
      console.error('Starting a checkout failed:', error instanceof Error ? error.name : 'unknown');
    }
    return { ok: false, notice };
  }
}

/**
 * What "Kupuję jako" offers on this platform (PLAN 3 invoicing, ADR 0033): invoices (a company or a person who asks),
 * bills (an unregistered seller, people only) or nothing when no invoicing service is connected, and the VAT the
 * prices include. Null when the platform is closed or cannot answer: the form then shows no fieldset.
 */
export async function checkoutBillingAction(): Promise<BillingOffer | null> {
  const area = await openPlatform();
  if (!area) return null;
  const tenantId = area.platform.id;
  try {
    return await withTenant(await getOrm(), tenantId, (em) =>
      checkoutBillingOffer({ em, tenantId }),
    );
  } catch (error) {
    console.error(
      'Reading the billing offer failed:',
      error instanceof Error ? error.name : 'unknown',
    );
    return null;
  }
}

export type FreeClaimResult =
  | { ok: true; status: 'confirm' | 'granted' }
  | { ok: false; fields: CheckoutErrors }
  | { ok: false; notice: CheckoutNotice | 'tooMany' };

const FREE_VALUES = z.object({ email: z.string().max(400), name: z.string().max(400) });

/**
 * "Odbierz" for a cart of free products (D7, ADR 0032): no payment. A product asking for a confirmation (double
 * opt-in, the default) is emailed as a link; the others open at once to the person with this email (a new student
 * account, or theirs), whose access email brings the sign-in link. Limited per email (products module) and per client.
 */
export async function claimFreeAction(refs: unknown, values: unknown): Promise<FreeClaimResult> {
  const cartRefs = REFS.safeParse(refs);
  const input = FREE_VALUES.safeParse(values);
  if (!cartRefs.success || !input.success) return { ok: false, notice: 'unexpected' };
  const fields = checkoutErrors(
    { ...input.data, plan: 'once', waiver: true },
    { installments: null },
  );
  if (Object.keys(fields).length > 0) return { ok: false, fields };
  const area = await openPlatform();
  if (!area) return { ok: false, notice: 'notForSale' };
  if (!takeClaim(clientOf((await headers()).get('x-forwarded-for')))) {
    return { ok: false, notice: 'tooMany' };
  }
  const tenantId = area.platform.id;
  const orm = await getOrm();
  const email = input.data.email.trim().toLowerCase();
  const name = input.data.name.trim();
  try {
    const cart = await withTenant(orm, tenantId, (em) =>
      saleItems({ em, tenantId }, cartRefs.data as CatalogRef[]),
    );
    if (cart.unavailable.length > 0) return { ok: false, notice: 'changed' };
    if (
      cart.items.length === 0 ||
      cart.items.some((item) => item.kind !== 'product' || item.amount > 0)
    ) {
      return { ok: false, notice: 'notForSale' };
    }
    const auth = getAuth();
    const origin = auth.studentAreaOrigin(area.platform);
    const t = await getTranslations('web.freeClaim.email');
    const links: string[] = [];
    // Each product once, however often the cart names it.
    const items = cart.items.filter(
      (item, index) => cart.items.findIndex((other) => other.refId === item.refId) === index,
    );
    for (const item of items) {
      const claim = await withTenant(orm, tenantId, (em) =>
        requestFreeClaim({ em, tenantId }, { productId: item.refId, email, name, now: new Date() }),
      );
      if (claim.status === 'confirm') {
        links.push(
          t('item', {
            product: item.title,
            url: `${origin}/checkout/confirm?token=${encodeURIComponent(claim.token)}`,
          }),
        );
        continue;
      }
      const { userId } = await auth.ensureStudent(tenantId, email);
      const bus = await getBus();
      await withTenant(orm, tenantId, (em) =>
        grantFreeProduct({ em, tenantId }, bus, { productId: item.refId, userId }),
      );
    }
    // One email for the whole cart, whatever it holds.
    if (links.length > 0) {
      await getMailer().send({
        to: email,
        fromName: area.platform.name,
        subject: t('subject', { platform: area.platform.name }),
        text: t('text', { name, platform: area.platform.name, links: links.join('\n\n') }),
      });
    }
    return { ok: true, status: links.length > 0 ? 'confirm' : 'granted' };
  } catch (error) {
    if (error instanceof ProductError && error.code === 'too-many-claims') {
      return { ok: false, notice: 'tooMany' };
    }
    console.error('A free claim failed:', error instanceof Error ? error.name : 'unknown');
    return { ok: false, notice: 'unexpected' };
  }
}

/**
 * "Potwierdź" on the link a free claim emailed (D7): a button, not the link itself, so mail scanners that open links
 * confirm nothing. The product opens to the email's owner; their access email brings the sign-in link.
 */
export async function confirmFreeClaimAction(token: unknown): Promise<'granted' | 'invalid'> {
  const value = z.string().min(16).max(200).safeParse(token);
  const area = await openPlatform();
  if (!value.success || !area) return 'invalid';
  const tenantId = area.platform.id;
  const orm = await getOrm();
  try {
    const claim = await withTenant(orm, tenantId, (em) =>
      confirmFreeClaim({ em, tenantId }, value.data),
    );
    if (!claim) return 'invalid';
    const { userId } = await getAuth().ensureStudent(tenantId, claim.email);
    const bus = await getBus();
    await withTenant(orm, tenantId, (em) =>
      grantFreeProduct({ em, tenantId }, bus, { productId: claim.productId, userId }),
    );
    return 'granted';
  } catch (error) {
    console.error(
      'Confirming a free claim failed:',
      error instanceof Error ? error.name : 'unknown',
    );
    return 'invalid';
  }
}

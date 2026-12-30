'use server';

import {
  cartSale,
  checkoutBillingOffer,
  recordCheckoutConsents,
  saleItems,
  saveCheckoutBilling,
  startCartCheckout,
  type CartSale,
  type CatalogRef,
  studentBrand,
} from '@openeduro/app';
import { confirmHeldConsents, holdConsents, legalKey, recordConsents } from '@openeduro/consents';
import { withTenant } from '@openeduro/db';
import { FALLBACK_BRAND_COLOR, freeClaimEmail } from '@openeduro/email';
import { BILLING_SCHEMA, type Billing } from '@openeduro/invoicing';
import {
  ProductError,
  confirmFreeClaim,
  grantFreeProduct,
  productSaleBySlug,
  requestFreeClaim,
} from '@openeduro/products';
import { getLocale } from 'next-intl/server';
import { headers } from 'next/headers';
import { getBus } from '../../../../lib/bus';
import {
  CHECKOUT_STARTS_PER_EMAIL,
  CHECKOUT_STARTS_PER_WINDOW,
  COUPON_TRIES_PER_WINDOW,
  clientOf,
  takeClaim,
} from '../../../../lib/claim-limit';
import { getMailer } from '../../../../lib/mailer';
import { z } from 'zod';
import { getAuth } from '../../../../lib/auth';
import {
  billingErrors,
  billingFailure,
  billingPayload,
  type BillingErrors,
} from '../../../../lib/billing-forms';
import { CART_KINDS, CART_MAX, type CartRef } from '../../../../lib/cart';
import {
  checkoutErrors,
  checkoutNotice,
  couponRefusal,
  couponRefusalOf,
  paidThankYouPath,
  thankYouUrl,
  type CheckoutErrors,
  type CheckoutNotice,
  type CouponRefusal,
} from '../../../../lib/checkout-forms';
import { getOrm } from '../../../../lib/db';
import { courseBySlug } from '../../../../lib/learning';
import { freeClaimConsents, legalLinks, tickedTexts } from '../../../../lib/legal';
import { getPaymentDeps, platformPublishableKey, stripeStubUrl } from '../../../../lib/payments';
import { studentPlatform } from '../../../../lib/student-platform';

/** A line of the cart as the platform sells it now: an item of the cart, or an offer the buyer added. */
export interface CartLine {
  kind: CartRef['kind'];
  id: string;
  title: string;
  /** Its price in this order (an offer's lower price). */
  amount: number;
  /** What the coupon takes off it. */
  discount: number;
  currency: string;
  /** An offer "Dodaj do koszyka teraz" the buyer added: removing it only takes the offer back. */
  offer: boolean;
}

/** An offer under the summary, priced by the server (ADR 0034 D5). */
export interface CartOfferView {
  kind: CartRef['kind'];
  id: string;
  title: string;
  /** Its price now, struck through. */
  price: number;
  /** What it costs in this order. */
  amount: number;
  currency: string;
  description: string | null;
  taken: boolean;
}

/** Why the typed code gives nothing: the coupons module's refusal, or too many codes tried from this client. */
export type CartCouponError = CouponRefusal | 'tooMany';

/** The cart at today's prices with its offers and the coupon's discount (ADR 0032, 0034). */
export interface CartQuote {
  lines: CartLine[];
  /** Items or offers the browser kept that are no longer for sale: the cart drops them. */
  unavailable: CartRef[];
  offers: CartOfferView[];
  coupon: { code: string; discount: number } | null;
  couponError: CartCouponError | null;
  /** Before the coupon. */
  subtotal: number;
  discount: number;
  total: number;
  /** The fewest installments every item paid for allows; null for at once only. */
  installments: number | null;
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
  /** A cart a coupon discounted to nothing is paid already (ADR 0034 D3): straight to the ThankYou page. */
  | { ok: true; paid: string }
  | { ok: false; fields: CheckoutErrors }
  /** The buyer's billing data (PLAN 3 invoicing, ADR 0033), field by field. */
  | { ok: false; billing: BillingErrors }
  /** The coupon refused for this buyer, shown at the coupon field (ADR 0034). */
  | { ok: false; coupon: CouponRefusal }
  | { ok: false; notice: CheckoutNotice };

// What the browser sends. Server actions are public endpoints: anything of another shape gets the generic failure.
const REFS = z.array(z.object({ kind: z.enum(CART_KINDS), id: z.string().max(64) })).max(CART_MAX);
const CART = z.object({
  refs: REFS,
  /** The offers the buyer added: kinds and ids only (ADR 0034). */
  offers: REFS.max(2).default([]),
  couponCode: z.string().max(40).nullish(),
});
const ADDRESS = z.string().max(200);
const BILLING_TEXT = z.string().max(400);
/** The consents under both forms (ADR 0042), and which documents the page showed with them. */
const CONSENTS = {
  terms: z.boolean(),
  marketing: z.boolean(),
  legalKey: z.string().max(2000),
};
const VALUES = z.object({
  ...CONSENTS,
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

/** The client of this request as the proxy saw it, for the limits. */
async function client(): Promise<string> {
  return clientOf((await headers()).get('x-forwarded-for'));
}

const cartKind = (kind: string): CartRef['kind'] => (kind === 'product' ? 'product' : 'course');
const sameRef = (a: { kind: string; id: string }, b: { kind: string; id: string }) =>
  a.kind === b.kind && a.id === b.id;

/** The sale as the browser shows it: ids, titles and amounts only. */
function quoteOf(sale: CartSale): CartQuote {
  const taken = sale.offers.filter((offer) => offer.taken);
  return {
    lines: sale.items.map((item) => ({
      kind: cartKind(item.kind),
      id: item.refId,
      title: item.title,
      amount: item.amount,
      discount: item.discount ?? 0,
      currency: item.currency,
      offer: taken.some((offer) => sameRef(offer, { kind: item.kind, id: item.refId })),
    })),
    unavailable: sale.unavailable.map(({ kind, id }) => ({ kind: cartKind(kind), id })),
    offers: sale.offers.map((offer) => ({
      kind: offer.kind,
      id: offer.id,
      title: offer.title,
      price: offer.price,
      amount: offer.amount,
      currency: offer.currency,
      description: offer.description,
      taken: offer.taken,
    })),
    coupon: sale.coupon,
    couponError: couponRefusalOf(sale.couponError),
    subtotal: sale.subtotal,
    discount: sale.discount,
    total: sale.total,
    installments: sale.installments,
  };
}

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

/**
 * The cart at today's prices (ADR 0032, 0034): the browser kept ids only, and names the offers it added and the code
 * typed in "Kod rabatowy"; every price comes from `cartSale`. A summary carrying a code counts against the client's
 * limit, so codes cannot be found by trying them; past it the code is left out and the buyer told to wait.
 */
export async function quoteCartAction(request: unknown): Promise<CartQuote | null> {
  const input = CART.safeParse(request);
  const area = await openPlatform();
  if (!input.success || !area) return null;
  const tenantId = area.platform.id;
  const code = input.data.couponCode?.trim() || null;
  const limited =
    code !== null && !takeClaim(`coupon:${await client()}`, Date.now(), COUPON_TRIES_PER_WINDOW);
  const sale = await withTenant(await getOrm(), tenantId, (em) =>
    cartSale(
      { em, tenantId },
      {
        refs: input.data.refs as CatalogRef[],
        offers: input.data.offers as CatalogRef[],
        couponCode: limited ? null : code,
      },
    ),
  );
  const quote = quoteOf(sale);
  return limited ? { ...quote, couponError: 'tooMany' } : quote;
}

/**
 * "Dalej" on mockup Checkout (PLAN 3, ADR 0030, 0032, 0034): the cart, its offers and its coupon are priced again by
 * `startCartCheckout`, never from the browser; the buyer becomes a student of the platform the address serves (a new
 * account, or their own) and the coupon is checked against that account. A cart discounted to nothing is paid at once
 * and goes to the ThankYou page; any other starts the order with Stripe. Anyone may buy, so nothing here tells whether
 * the email already had an account (ADR 0028). Limited per client and per email.
 */
export async function startCheckoutAction(cart: unknown, values: unknown): Promise<CheckoutStart> {
  const request = CART.safeParse(cart);
  const input = VALUES.safeParse(values);
  if (!request.success || !input.success) return { ok: false, notice: 'unexpected' };
  const area = await openPlatform();
  if (!area) return { ok: false, notice: 'notForSale' };
  if (!takeClaim(`checkout:${await client()}`, Date.now(), CHECKOUT_STARTS_PER_WINDOW)) {
    return { ok: false, notice: 'tooMany' };
  }
  const tenantId = area.platform.id;
  const orm = await getOrm();
  const cartRequest = {
    refs: request.data.refs as CatalogRef[],
    offers: request.data.offers as CatalogRef[],
    couponCode: request.data.couponCode?.trim() || null,
  };
  try {
    const sale = await withTenant(orm, tenantId, (em) => cartSale({ em, tenantId }, cartRequest));
    if (sale.unavailable.length > 0) return { ok: false, notice: 'changed' };
    if (sale.items.length === 0 || sale.subtotal === 0) return { ok: false, notice: 'notForSale' };
    const refused = couponRefusalOf(sale.couponError);
    if (refused) return { ok: false, coupon: refused };
    const allowed = sale.installments;
    const links = await legalLinks(area);
    if (input.data.legalKey !== legalKey(links)) return { ok: false, notice: 'legalChanged' };
    const fields = checkoutErrors(input.data, { installments: allowed, legal: links.length > 0 });
    if (Object.keys(fields).length > 0) return { ok: false, fields };
    // The buyer's billing data, checked like the form does against what the checkout offers now (bills to persons
    // only for an unregistered seller), then with the invoicing module's schema (ADR 0033). Where no document is
    // offered any more (e.g. the service was disconnected since the page opened), it is not asked for: none is kept.
    const offer = await withTenant(orm, tenantId, (em) => checkoutBillingOffer({ em, tenantId }));
    let billing: Billing | null = null;
    if (input.data.billing && offer.documents) {
      const errors = billingErrors(input.data.billing, offer.documents);
      if (Object.keys(errors).length > 0) return { ok: false, billing: errors };
      const parsed = BILLING_SCHEMA.safeParse(billingPayload(input.data.billing));
      if (!parsed.success) return { ok: false, notice: 'unexpected' };
      billing = parsed.data;
    }

    const email = input.data.email.trim().toLowerCase();
    if (!takeClaim(`checkout-email:${email}`, Date.now(), CHECKOUT_STARTS_PER_EMAIL)) {
      return { ok: false, notice: 'tooMany' };
    }
    const auth = getAuth();
    // The buyer is only ever the account of the checkout's email: the coupon's limits count it.
    const { userId } = await auth.ensureStudent(tenantId, email);
    const installments = input.data.plan === 'installments' ? (allowed ?? 1) : 1;
    const events = await getBus();
    const locale = await getLocale();
    const texts = await tickedTexts(input.data, links, area.platform.name);
    const started = await withTenant(orm, tenantId, async (em) => {
      const order = await startCartCheckout({ em, tenantId }, getPaymentDeps(), events, {
        ...cartRequest,
        buyer: { userId, email, name: input.data.name.trim() },
        installments,
        returnUrl: thankYouUrl(auth.studentAreaOrigin(area.platform)),
      });
      // Kept with the order it belongs to, in the same transaction: invoicing reads it once the order is paid. Where
      // the offer changed meanwhile, invoicing keeps nothing (`skipped`) and the order goes on without a document;
      // a company where only bills are issued now is refused (`person-only`), and the order with it.
      if (billing) await saveCheckoutBilling({ em, tenantId }, order.orderId, billing);
      // The proof of what the buyer agreed to stands or falls with the order (ADR 0042).
      await recordCheckoutConsents(
        { em, tenantId },
        { userId, orderId: order.orderId, locale, texts, links },
      );
      return order;
    });
    if (started.paid) return { ok: true, paid: paidThankYouPath(started.checkoutSessionId) };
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
    const coupon = couponRefusal(error);
    if (coupon) return { ok: false, coupon };
    const refused = billingFailure(error);
    if (refused) return { ok: false, billing: refused };
    const notice = checkoutNotice(error);
    if (notice === 'unexpected') {
      // The kind only: the request held the buyer's details (invariant 11).
      console.error('Starting a checkout failed:', error instanceof Error ? error.name : 'unknown');
    }
    return { ok: false, notice };
  }
}

export type FreeClaimResult =
  | { ok: true; status: 'confirm' | 'granted' }
  | { ok: false; fields: CheckoutErrors }
  | { ok: false; notice: CheckoutNotice | 'tooMany' };

const FREE_VALUES = z.object({
  email: z.string().max(400),
  name: z.string().max(400),
  ...CONSENTS,
});

/**
 * "Odbierz" for a cart of free products (D7, ADR 0032): no payment. A product asking for a confirmation (double
 * opt-in, the default) is emailed as a link; the others open at once to the person with this email (a new student
 * account, or theirs), whose access email brings the sign-in link. Limited per email (products module) and per client.
 */
export async function claimFreeAction(refs: unknown, values: unknown): Promise<FreeClaimResult> {
  const cartRefs = REFS.safeParse(refs);
  const input = FREE_VALUES.safeParse(values);
  if (!cartRefs.success || !input.success) return { ok: false, notice: 'unexpected' };
  const area = await openPlatform();
  if (!area) return { ok: false, notice: 'notForSale' };
  const documents = await legalLinks(area);
  if (input.data.legalKey !== legalKey(documents)) return { ok: false, notice: 'legalChanged' };
  const fields = checkoutErrors(
    { ...input.data, plan: 'once', waiver: true },
    { installments: null, legal: documents.length > 0 },
  );
  if (Object.keys(fields).length > 0) return { ok: false, fields };
  if (!takeClaim(await client())) {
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
    const links: { title: string; url: string }[] = [];
    // Each product once, however often the cart names it.
    const items = cart.items.filter(
      (item, index) => cart.items.findIndex((other) => other.refId === item.refId) === index,
    );
    const given = {
      locale: await getLocale(),
      source: 'free-claim' as const,
      consents: await freeClaimConsents(input.data, documents, area.platform.name),
    };
    let recorded = false;
    for (const item of items) {
      const claim = await withTenant(orm, tenantId, async (em) => {
        const requested = await requestFreeClaim(
          { em, tenantId },
          { productId: item.refId, email, name, now: new Date() },
        );
        // Nobody proved this email is theirs yet: the consents count once the link is confirmed (ADR 0042, D7).
        if (requested.status === 'confirm') {
          await holdConsents({ em, tenantId }, { ...given, token: requested.token });
        }
        return requested;
      });
      if (claim.status === 'confirm') {
        links.push({
          title: item.title,
          url: `${origin}/checkout/confirm?token=${encodeURIComponent(claim.token)}`,
        });
        continue;
      }
      const { userId } = await auth.ensureStudent(tenantId, email);
      const bus = await getBus();
      await withTenant(orm, tenantId, async (em) => {
        await grantFreeProduct({ em, tenantId }, bus, { productId: item.refId, userId });
        // Once for the cart, however many products open at once.
        if (!recorded) await recordConsents({ em, tenantId }, { ...given, userId });
      });
      recorded = true;
    }
    // One email for the whole cart, whatever it holds.
    if (links.length > 0) {
      // The claims exist already: a failed brand lookup sends the email with the default accent rather than failing.
      const brand = await withTenant(orm, tenantId, (em) => studentBrand({ em, tenantId })).catch(
        () => ({ color: FALLBACK_BRAND_COLOR, seller: null }),
      );
      await getMailer().send(
        freeClaimEmail({
          locale: (await getLocale()) === 'en' ? 'en' : 'pl',
          to: email,
          brand: { platform: area.platform.name, ...brand },
          name,
          items: links,
        }),
      );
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
    // The link proves the address is theirs, so the name typed with it may name the account.
    await getAuth().nameNewStudent(userId, claim.name);
    const bus = await getBus();
    await withTenant(orm, tenantId, async (em) => {
      await grantFreeProduct({ em, tenantId }, bus, { productId: claim.productId, userId });
      await confirmHeldConsents({ em, tenantId }, { token: value.data, userId });
    });
    return 'granted';
  } catch (error) {
    console.error(
      'Confirming a free claim failed:',
      error instanceof Error ? error.name : 'unknown',
    );
    return 'invalid';
  }
}

'use server';

import { saleItems, type CatalogRef } from '@openeduro/app';
import { withTenant } from '@openeduro/db';
import { startCheckout } from '@openeduro/payments';
import { z } from 'zod';
import { getAuth } from '../../../../lib/auth';
import { CART_KINDS, CART_MAX, type CartRef } from '../../../../lib/cart';
import {
  checkoutErrors,
  checkoutNotice,
  thankYouUrl,
  type CheckoutErrors,
  type CheckoutNotice,
} from '../../../../lib/checkout-forms';
import { getOrm } from '../../../../lib/db';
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
  | { ok: false; notice: CheckoutNotice };

// What the browser sends. Server actions are public endpoints: anything of another shape gets the generic failure.
const REFS = z.array(z.object({ kind: z.enum(CART_KINDS), id: z.string().max(64) })).max(CART_MAX);
const ADDRESS = z.string().max(200);
const VALUES = z.object({
  email: z.string().max(400),
  name: z.string().max(400),
  plan: z.enum(['once', 'installments']),
  waiver: z.boolean(),
});

/** The platform the address serves, while it is open. */
async function openPlatform() {
  const area = await studentPlatform();
  return area.closed ? null : area;
}

/** The fewest installments every line allows, or null when one has none (ADR 0032). */
const cartInstallments = (lines: readonly { installments: number | null }[]) =>
  lines.length > 0 && lines.every((line) => line.installments !== null)
    ? Math.min(...lines.map((line) => line.installments ?? 0))
    : null;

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
      return course ? { kind: 'course', id: course.id } : null;
    }
    return null;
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

    const auth = getAuth();
    const email = input.data.email.trim().toLowerCase();
    const { userId } = await auth.ensureStudent(tenantId, email);
    const installments = input.data.plan === 'installments' ? (allowed ?? 1) : 1;
    const started = await withTenant(orm, tenantId, (em) =>
      startCheckout({ em, tenantId }, getPaymentDeps(), {
        items: cart.items,
        buyer: { userId, email, name: input.data.name.trim() },
        installments,
        returnUrl: thankYouUrl(auth.studentAreaOrigin(area.platform)),
      }),
    );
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

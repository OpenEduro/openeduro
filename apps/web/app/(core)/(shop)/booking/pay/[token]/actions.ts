'use server';

import { bookingSale, recordCheckoutConsents, startBookingCheckout } from '@openeduro/app';
import { bookingByToken } from '@openeduro/booking';
import { legalKey } from '@openeduro/consents';
import { withTenant } from '@openeduro/db';
import { getLocale } from 'next-intl/server';
import { headers } from 'next/headers';
import { z } from 'zod';
import { getAuth } from '../../../../../../lib/auth';
import { billingFailure, type BillingErrors } from '../../../../../../lib/billing-forms';
import { bookingNotice } from '../../../../../../lib/booking-forms';
import { getBus } from '../../../../../../lib/bus';
import {
  checkoutNotice,
  couponRefusal,
  couponRefusalOf,
  paidThankYouPath,
  thankYouUrl,
  type CheckoutNotice,
  type CouponRefusal,
} from '../../../../../../lib/checkout-forms';
import {
  CHECKOUT_STARTS_PER_EMAIL,
  CHECKOUT_STARTS_PER_WINDOW,
  COUPON_TRIES_PER_WINDOW,
  clientOf,
  takeClaim,
} from '../../../../../../lib/claim-limit';
import { getOrm } from '../../../../../../lib/db';
import { bookingTexts, legalLinks } from '../../../../../../lib/legal';
import {
  BILLING_INPUT,
  checkedBilling,
  startedPayment,
  type PaymentStart,
} from '../../../../../../lib/payment-start';
import { getPaymentDeps } from '../../../../../../lib/payments';
import { studentPlatform } from '../../../../../../lib/student-platform';

// Server actions of a meeting's payment page (ADR 0058, D2). The secret of its address names the meeting; the price
// and the coupon's discount always come from the server.

/** The secret of a held meeting's address. */
const TOKEN = z.string().min(16).max(200);
const CODE = z.string().trim().max(40).nullable();

export interface BookingQuote {
  discount: number;
  total: number;
  coupon: string | null;
  couponError: CouponRefusal | 'tooMany' | null;
}

const client = async () => clientOf((await headers()).get('x-forwarded-for'));

/** The meeting's price with a code; null once its time was given up. */
export async function quoteBookingAction(
  token: unknown,
  couponCode: unknown,
): Promise<BookingQuote | null> {
  const key = TOKEN.safeParse(token);
  const code = CODE.safeParse(couponCode);
  const area = await studentPlatform();
  if (!key.success || !code.success || area.closed) return null;
  const limited =
    Boolean(code.data) &&
    !takeClaim(`coupon:${await client()}`, Date.now(), COUPON_TRIES_PER_WINDOW);
  const tenantId = area.platform.id;
  return withTenant(await getOrm(), tenantId, async (em) => {
    const context = { em, tenantId };
    const booking = await bookingByToken(context, key.data);
    if (booking?.status !== 'held') return null;
    const sale = await bookingSale(context, booking, {
      couponCode: limited ? null : code.data || null,
    });
    return {
      discount: sale.discount,
      total: sale.total,
      coupon: sale.coupon?.code ?? null,
      couponError: limited ? ('tooMany' as const) : couponRefusalOf(sale.couponError),
    };
  });
}

const VALUES = z.object({
  couponCode: CODE,
  billing: BILLING_INPUT,
  terms: z.boolean(),
  withdrawal: z.boolean(),
  marketing: z.boolean(),
  legalKey: z.string().max(2000),
});

export type BookingPayStart =
  /** `heldUntil`: how long the time now waits for the payment. */
  | { ok: true; payment: PaymentStart; heldUntil: string }
  /** A coupon left nothing to pay: straight to the ThankYou page. */
  | { ok: true; paid: string }
  | { ok: false; fields: ('terms' | 'withdrawal')[] }
  | { ok: false; billing: BillingErrors }
  | { ok: false; coupon: CouponRefusal }
  | { ok: false; notice: CheckoutNotice | 'holdEnded' | 'underway' };

/**
 * "Dalej" of the payment page: an order of its own for the meeting, with the buyer's documents and consents in one
 * transaction. The buyer is the account of the meeting's email, a new one when it has none (D3).
 */
export async function startBookingPaymentAction(
  token: unknown,
  input: unknown,
): Promise<BookingPayStart> {
  const key = TOKEN.safeParse(token);
  const values = VALUES.safeParse(input);
  if (!key.success || !values.success) return { ok: false, notice: 'unexpected' };
  const area = await studentPlatform();
  if (area.closed) return { ok: false, notice: 'notForSale' };
  if (!takeClaim(`checkout:${await client()}`, Date.now(), CHECKOUT_STARTS_PER_WINDOW)) {
    return { ok: false, notice: 'tooMany' };
  }
  const tenantId = area.platform.id;
  const orm = await getOrm();
  const { data } = values;
  try {
    const booking = await withTenant(orm, tenantId, (em) =>
      bookingByToken({ em, tenantId }, key.data),
    );
    if (booking?.status !== 'held') return { ok: false, notice: 'holdEnded' };
    const links = await legalLinks(area);
    if (data.legalKey !== legalKey(links)) return { ok: false, notice: 'legalChanged' };
    const missing = [
      ...(links.length > 0 && !data.terms ? (['terms'] as const) : []),
      ...(data.withdrawal ? [] : (['withdrawal'] as const)),
    ];
    if (missing.length > 0) return { ok: false, fields: missing };
    const checked = await checkedBilling(tenantId, data.billing);
    if (!checked.ok) return { ok: false, billing: checked.errors };
    const { email } = booking.client;
    if (!takeClaim(`checkout-email:${email}`, Date.now(), CHECKOUT_STARTS_PER_EMAIL)) {
      return { ok: false, notice: 'tooMany' };
    }
    const auth = getAuth();
    const { userId } = await auth.ensureStudent(tenantId, email);
    const events = await getBus();
    const locale = await getLocale();
    const texts = await bookingTexts(data, links, area.platform.name);
    const { started, heldUntil } = await withTenant(orm, tenantId, async (em) => {
      const context = { em, tenantId };
      const order = await startBookingCheckout(context, getPaymentDeps(), events, {
        token: key.data,
        userId,
        couponCode: data.couponCode || null,
        billing: checked.billing,
        returnUrl: thankYouUrl(auth.studentAreaOrigin(area.platform)),
      });
      await recordCheckoutConsents(context, events, {
        userId,
        orderId: order.orderId,
        locale,
        texts,
        links,
      });
      const held = await bookingByToken(context, key.data);
      return { started: order, heldUntil: held?.heldUntil ?? new Date() };
    });
    if (started.paid) return { ok: true, paid: paidThankYouPath(started.checkoutSessionId) };
    const payment = startedPayment(started, 1);
    return payment
      ? { ok: true, payment, heldUntil: heldUntil.toISOString() }
      : { ok: false, notice: 'notReady' };
  } catch (error) {
    const coupon = couponRefusal(error);
    if (coupon) return { ok: false, coupon };
    const billing = billingFailure(error);
    if (billing) return { ok: false, billing };
    const refusal = bookingNotice(error);
    // Given up, and maybe deleted already.
    if (refusal === 'holdEnded' || refusal === 'notFound')
      return { ok: false, notice: 'holdEnded' };
    if (refusal === 'conflict') return { ok: false, notice: 'underway' };
    const notice = checkoutNotice(error);
    if (notice === 'unexpected') {
      // The kind only: the request held the buyer's details (invariant 11).
      console.error(
        'Starting a payment for a meeting failed:',
        error instanceof Error ? error.name : 'unknown',
      );
    }
    return { ok: false, notice };
  }
}

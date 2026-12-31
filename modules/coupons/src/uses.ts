import type { TenantContext } from '@openeduro/platform';
import { z } from 'zod';
import { countedUses, ruleOf, type CouponRow } from './coupons';
import { Coupon, CouponUse } from './entity';
import { CouponError, isId } from './errors';
import { discountCart, isCouponCode, normalizeCode, type CartLine } from './rules';

/** A coupon's discount on a cart, line by line in the cart's order. */
export interface CouponQuote {
  couponId: string;
  code: string;
  /** What it takes off each line; they add up to `discount`. */
  discounts: number[];
  discount: number;
}

/** The buyer as far as they are known: the checkout's cart may not know them yet. */
export interface CouponBuyer {
  userId?: string | null;
  email?: string | null;
}

export interface QuoteInput {
  code: string;
  lines: readonly CartLine[];
  buyer?: CouponBuyer | null;
  now?: Date;
}

/** Use statuses: from the checkout's start, with the paid order, given back by a whole refund. */
const PENDING = 'pending';
const PAID = 'paid';
const RETURNED = 'returned';

/** One checkout at a time takes a coupon's uses: its limits hold however many start at once (D4). */
async function lockUses({ em, tenantId }: TenantContext, couponId: string): Promise<void> {
  await em.execute('select pg_advisory_xact_lock(hashtextextended(?, 0))', [
    `coupons-uses:${tenantId}:${couponId}`,
  ]);
}

/** A person's uses: by their account or by their email (D4). */
const personOf = ({ userId, email }: CouponBuyer) => [
  ...(userId ? [{ userId }] : []),
  ...(email ? [{ email: email.toLowerCase() }] : []),
];

/**
 * Whether the coupon can be used on the cart by the buyer now, and its discount; a `CouponError` otherwise. The order of
 * the checks is what the buyer is told first.
 */
async function check(
  context: TenantContext,
  { code, lines, buyer, now = new Date() }: QuoteInput,
  lock: boolean,
): Promise<{ coupon: CouponRow; quote: CouponQuote }> {
  const normalized = normalizeCode(code);
  if (!isCouponCode(normalized)) throw new CouponError('not-found');
  const { em } = context;
  const found = await em.findOne(Coupon, { code: normalized }, { refresh: true });
  if (!found) throw new CouponError('not-found');
  if (lock) await lockUses(context, found.id);
  // Read again under the lock: "Zakończ teraz" may have ended it meanwhile.
  const coupon = lock ? await em.findOneOrFail(Coupon, { id: found.id }, { refresh: true }) : found;
  const started = coupon.startsAt.getTime() <= now.getTime();
  const ended = Boolean(coupon.endsAt && coupon.endsAt.getTime() <= now.getTime());
  if (!started || ended) throw new CouponError('not-active');
  if (coupon.userId && buyer?.userId && buyer.userId !== coupon.userId) {
    throw new CouponError('not-for-you');
  }
  const email = buyer?.email?.toLowerCase();
  if (email && coupon.emails && !coupon.emails.includes(email)) {
    throw new CouponError('not-for-you');
  }
  const discount = discountCart(ruleOf(coupon), lines);
  if (!discount.ok) throw new CouponError(discount.code);
  const counted = { coupon: coupon.id, ...countedUses(now) };
  if (coupon.usesMax && (await em.count(CouponUse, counted)) >= coupon.usesMax) {
    throw new CouponError('used-up');
  }
  const person = buyer ? personOf(buyer) : [];
  if (
    person.length > 0 &&
    (await em.count(CouponUse, { $and: [counted, { $or: person }] })) >= coupon.perPerson
  ) {
    throw new CouponError('used-by-you');
  }
  return {
    coupon,
    quote: {
      couponId: coupon.id,
      code: coupon.code,
      discounts: discount.discounts,
      discount: discount.discounts.reduce((sum, part) => sum + part, 0),
    },
  };
}

/**
 * The code's discount on the cart (the checkout's "Użyj"), checked against the buyer as far as they are known: with
 * their email, its list and their uses too. Takes nothing: `redeemCoupon` does when the checkout starts.
 */
export async function quoteCoupon(context: TenantContext, input: QuoteInput): Promise<CouponQuote> {
  return (await check(context, input, false)).quote;
}

const REDEEM = z.object({
  orderId: z.uuid(),
  buyer: z.object({ userId: z.string().min(1).max(64), email: z.email().max(254) }),
});

/**
 * Takes a use of the coupon for an order that just started ("Dalej", D4): checked again with the buyer, under the
 * coupon's lock, so its limits hold however many checkouts start at once; the use is pending until the order is paid.
 * Called in the checkout's transaction, after payments created the order: a refusal rolls the order back.
 */
export async function redeemCoupon(
  context: TenantContext,
  input: QuoteInput & { orderId: string; buyer: { userId: string; email: string } },
): Promise<CouponQuote> {
  const { orderId, buyer } = REDEEM.parse(input);
  const { coupon, quote } = await check(context, input, true);
  context.em.create(CouponUse, {
    tenantId: context.tenantId,
    coupon,
    orderId,
    userId: buyer.userId,
    email: buyer.email.toLowerCase(),
    status: PENDING,
    discount: quote.discount,
    createdAt: input.now ?? new Date(),
  });
  await context.em.flush();
  return quote;
}

/**
 * The person's orders that hold a use of the code without being paid yet (ADR 0048), the earliest first; one so old
 * that its use no longer counts is left alone: whoever
 * starts another checkout with the code gives these up, so a checkout nobody pays never keeps the code from them.
 */
export async function pendingUses(
  { em }: TenantContext,
  { code, buyer, now = new Date() }: { code: string; buyer: CouponBuyer; now?: Date },
): Promise<string[]> {
  const normalized = normalizeCode(code);
  const person = personOf(buyer);
  if (!isCouponCode(normalized) || person.length === 0) return [];
  const uses = await em.find(
    CouponUse,
    {
      $and: [{ coupon: { code: normalized }, status: PENDING }, countedUses(now), { $or: person }],
    },
    { orderBy: { createdAt: 'asc' } },
  );
  return uses.map((use) => use.orderId);
}

/** The order of a pending use was paid: the use counts for good. Nothing for an order without a coupon. */
export async function couponUsePaid(context: TenantContext, orderId: string): Promise<void> {
  if (!isId(orderId)) return;
  await context.em.nativeUpdate(CouponUse, { orderId, status: PENDING }, { status: PAID });
}

/** The order was refunded whole (D4): its use is given back. Nothing for an order without a coupon. */
export async function returnCouponUse(context: TenantContext, orderId: string): Promise<void> {
  if (!isId(orderId)) return;
  await context.em.nativeUpdate(
    CouponUse,
    { orderId, status: { $in: [PENDING, PAID] } },
    { status: RETURNED },
  );
}

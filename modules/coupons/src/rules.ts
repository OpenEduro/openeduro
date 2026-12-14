/**
 * Rules of the coupons module (PLAN 3, ADR 0034). Browser-safe and pure: the Coupons screen and the checkout use them
 * too. Amounts are integer minor units (invariant 8).
 */

/** What a cart can hold (ADR 0032): coupons apply to these. */
export const ITEM_KINDS = ['course', 'product'] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];

export const CURRENCIES = ['PLN', 'EUR'] as const;
export type Currency = (typeof CURRENCIES)[number];

/** A percent off, or an amount off in the coupon's currency. */
export const DISCOUNT_KINDS = ['percent', 'amount'] as const;
export type DiscountKind = (typeof DISCOUNT_KINDS)[number];

/** "Dotyczy" (D2): everything, all courses, all products, or the chosen courses and products. */
export const APPLIES_TO = ['all', 'courses', 'products', 'items'] as const;
export type AppliesTo = (typeof APPLIES_TO)[number];

export const COUPON_STATUSES = ['scheduled', 'active', 'expired'] as const;
export type CouponStatus = (typeof COUPON_STATUSES)[number];

/** Mockup Coupons: 3–20 capitals, digits, `_` and `-`. */
export const COUPON_CODE = /^[A-Z0-9_-]{3,20}$/;
export const PERCENT_MAX = 100;
export const PER_PERSON_MAX = 10;
/** "Dla kogo": at most this many emails (D2). */
export const EMAILS_MAX = 100;
/** "Dotyczy": at most this many chosen items. */
export const ITEMS_MAX = 100;
/** Offers ("Dodaj do koszyka teraz", D5): at most this many per course or product, and per cart. */
export const OFFERS_MAX = 2;
/** A pending order holds its coupon use this long (D4): an order not paid by then gives it back. */
export const PENDING_USE_MS = 24 * 60 * 60 * 1000;

/** Codes are matched whatever the case the buyer types: kept in capitals. */
export const normalizeCode = (code: string): string => code.trim().toUpperCase();

export const isCouponCode = (code: string): boolean => COUPON_CODE.test(code);

/** `percent`% of `amount`, rounded half up. */
export function percentOf(amount: number, percent: number): number {
  // Below 2^53: the amounts are at most 2^31 and the percent at most 100.
  return Math.floor((amount * percent + 50) / 100);
}

const compareBig = (a: bigint, b: bigint): number => (a > b ? 1 : a < b ? -1 : 0);

/**
 * Splits `amount` over `weights` in proportion, by the largest remainder: the parts sum to `amount` exactly, and ties
 * go to the earlier weight. A part never exceeds its weight while `amount` is at most the weights' sum.
 */
export function allocate(amount: number, weights: readonly number[]): number[] {
  if (!Number.isInteger(amount) || amount < 0) {
    throw new RangeError('The amount must be a whole number ≥ 0');
  }
  if (weights.some((weight) => !Number.isInteger(weight) || weight < 0)) {
    throw new RangeError('Weights must be whole numbers ≥ 0');
  }
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  if (amount === 0) return weights.map(() => 0);
  if (total === 0) throw new RangeError('Nothing to split the amount over');
  // In BigInt: amount × weight can pass 2^53, where floating point would misorder the remainders.
  const sum = BigInt(total);
  const products = weights.map((weight) => BigInt(amount) * BigInt(weight));
  const quotas = products.map((product) => product / sum);
  const remainders = products.map((product, index) => product - (quotas[index] ?? 0n) * sum);
  const floors = quotas.map(Number);
  let left = amount - floors.reduce((added, part) => added + part, 0);
  const order = weights
    .map((_, index) => index)
    .sort((a, b) => compareBig(remainders[b] ?? 0n, remainders[a] ?? 0n) || a - b);
  const parts = [...floors];
  for (const index of order) {
    if (left === 0) break;
    parts[index] = (parts[index] ?? 0) + 1;
    left -= 1;
  }
  return parts;
}

/** An item of a cart as a coupon sees it: its price now. */
export interface CartLine {
  kind: string;
  refId: string;
  amount: number;
  currency: string;
}

/** What decides a coupon's discount on a cart. */
export interface DiscountRule {
  kind: DiscountKind;
  /** Whole percent (1–100), or an amount in `currency`. */
  value: number;
  /** Needed for an amount and for a minimum; a percent coupon without a minimum fits any currency. */
  currency: Currency | null;
  appliesTo: AppliesTo;
  items: readonly { kind: ItemKind; refId: string }[];
  /** The cart's value (before the discount) needed, in `currency`. */
  minimumAmount: number | null;
}

/**
 * - `not-applicable`: nothing in the cart is paid for and named by the coupon, or the cart is in another currency;
 * - `below-minimum`: the cart is worth less than the coupon's minimum.
 */
export type DiscountRefusal = 'not-applicable' | 'below-minimum';

export type CartDiscount = { ok: true; discounts: number[] } | { ok: false; code: DiscountRefusal };

function applies(rule: DiscountRule, line: CartLine): boolean {
  switch (rule.appliesTo) {
    case 'all':
      return true;
    case 'courses':
      return line.kind === 'course';
    case 'products':
      return line.kind === 'product';
    case 'items':
      return rule.items.some((item) => item.kind === line.kind && item.refId === line.refId);
  }
}

/**
 * A coupon's discount on each line of a cart (D2): a percent is taken once of what it applies to (rounded half up), an
 * amount up to what it applies to; either is split over those lines by the largest remainder, so the discounts add up
 * exactly and no line goes below 0. Free lines are never discounted.
 */
export function discountCart(rule: DiscountRule, lines: readonly CartLine[]): CartDiscount {
  const currency = lines[0]?.currency;
  if (rule.currency && currency !== rule.currency) return { ok: false, code: 'not-applicable' };
  const value = lines.reduce((sum, line) => sum + line.amount, 0);
  if (rule.minimumAmount !== null && value < rule.minimumAmount) {
    return { ok: false, code: 'below-minimum' };
  }
  const weights = lines.map((line) => (line.amount > 0 && applies(rule, line) ? line.amount : 0));
  const eligible = weights.reduce((sum, weight) => sum + weight, 0);
  if (eligible === 0) return { ok: false, code: 'not-applicable' };
  const total =
    rule.kind === 'percent' ? percentOf(eligible, rule.value) : Math.min(rule.value, eligible);
  // A percent that rounds to nothing takes nothing off: no use is taken for it.
  if (total === 0) return { ok: false, code: 'not-applicable' };
  return { ok: true, discounts: allocate(total, weights) };
}

/** Scheduled before its start, active within its window, expired from its end (or since "Zakończ teraz"). */
export function couponStatus(
  { startsAt, endsAt }: { startsAt: Date; endsAt: Date | null },
  now: Date,
): CouponStatus {
  if (endsAt && endsAt.getTime() <= now.getTime()) return 'expired';
  if (startsAt.getTime() > now.getTime()) return 'scheduled';
  return 'active';
}

import { describe, expect, it } from 'vitest';
import {
  allocate,
  couponStatus,
  discountCart,
  isCouponCode,
  normalizeCode,
  percentOf,
  type DiscountRule,
} from '../src/rules';

const course = (amount: number, refId = 'c1') =>
  ({ kind: 'course', refId, amount, currency: 'PLN' }) as const;
const product = (amount: number, refId = 'p1') =>
  ({ kind: 'product', refId, amount, currency: 'PLN' }) as const;

const rule = (fields: Partial<DiscountRule> = {}): DiscountRule => ({
  kind: 'percent',
  value: 20,
  currency: null,
  appliesTo: 'all',
  items: [],
  minimumAmount: null,
  ...fields,
});

describe('coupon codes (ADR 0034, mockup Coupons)', () => {
  it('are 3–20 capitals, digits, _ and -, matched whatever the case the buyer types', () => {
    expect(normalizeCode('  wiosna20 ')).toBe('WIOSNA20');
    expect(isCouponCode('WIOSNA-20_X')).toBe(true);
    for (const code of ['AB', 'A'.repeat(21), 'WIOSNA 20', 'ZNIŻKA', 'wiosna20']) {
      expect(isCouponCode(code)).toBe(false);
    }
  });
});

describe('amounts (invariant 8: integer minor units)', () => {
  it('rounds a percent of an amount half up', () => {
    expect(percentOf(49_700, 20)).toBe(9_940);
    expect(percentOf(999, 15)).toBe(150); // 149.85
    expect(percentOf(10, 15)).toBe(2); // 1.5 → 2
    expect(percentOf(10, 14)).toBe(1); // 1.4 → 1
    expect(percentOf(2_147_483_647, 100)).toBe(2_147_483_647);
  });

  it('splits an amount over weights by the largest remainder, exactly, never past a weight', () => {
    expect(allocate(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(allocate(5_000, [49_700, 2_900])).toEqual([4_724, 276]);
    expect(allocate(0, [5, 5])).toEqual([0, 0]);
    expect(allocate(10, [10, 0])).toEqual([10, 0]);
    const parts = allocate(2_147_483_647, [2_147_483_647, 1, 3]);
    expect(parts.reduce((sum, part) => sum + part, 0)).toBe(2_147_483_647);
    expect(() => allocate(-1, [1])).toThrow(RangeError);
    expect(() => allocate(1, [0])).toThrow(RangeError);
  });
});

describe('a coupon’s discount on a cart (D2)', () => {
  it('takes a percent off the items it applies to, rounded once for the cart and split exactly', () => {
    const lines = [course(49_700), product(2_900), product(0, 'free')];
    expect(discountCart(rule(), lines)).toEqual({ ok: true, discounts: [9_940, 580, 0] });
    // 15% of 999 + 999 = 299.7 → 300, split by the largest remainder.
    expect(discountCart(rule({ value: 15 }), [course(999), product(999)])).toEqual({
      ok: true,
      discounts: [150, 150],
    });
    expect(discountCart(rule({ value: 100 }), lines)).toEqual({
      ok: true,
      discounts: [49_700, 2_900, 0],
    });
  });

  it('splits an amount over the items it applies to, never below 0', () => {
    const amount = rule({ kind: 'amount', value: 5_000, currency: 'PLN' });
    expect(discountCart(amount, [course(49_700), product(2_900)])).toEqual({
      ok: true,
      discounts: [4_724, 276],
    });
    // More than the items cost: they cost nothing.
    expect(
      discountCart(rule({ kind: 'amount', value: 100_000, currency: 'PLN' }), [product(2_900)]),
    ).toEqual({ ok: true, discounts: [2_900] });
  });

  it('applies only to what it names: all, courses, products, or chosen items', () => {
    const lines = [course(10_000, 'c1'), product(5_000, 'p1'), course(20_000, 'c2')];
    expect(discountCart(rule({ appliesTo: 'courses', value: 10 }), lines)).toEqual({
      ok: true,
      discounts: [1_000, 0, 2_000],
    });
    expect(discountCart(rule({ appliesTo: 'products', value: 10 }), lines)).toEqual({
      ok: true,
      discounts: [0, 500, 0],
    });
    expect(
      discountCart(
        rule({
          appliesTo: 'items',
          value: 10,
          items: [
            { kind: 'course', refId: 'c2' },
            { kind: 'product', refId: 'p1' },
          ],
        }),
        lines,
      ),
    ).toEqual({ ok: true, discounts: [0, 500, 2_000] });
    expect(discountCart(rule({ appliesTo: 'products' }), [course(10_000)])).toEqual({
      ok: false,
      code: 'not-applicable',
    });
    // Free items are never discounted, so a cart of them has nothing to apply to.
    expect(discountCart(rule(), [product(0)])).toEqual({ ok: false, code: 'not-applicable' });
  });

  it('refuses a percent that rounds to nothing on the cart, so no use is taken for nothing', () => {
    expect(discountCart(rule({ value: 1 }), [course(49)])).toEqual({
      ok: false,
      code: 'not-applicable',
    });
    expect(discountCart(rule({ value: 1 }), [course(50)])).toEqual({ ok: true, discounts: [1] });
  });

  it('needs the cart in the coupon’s currency for an amount or a minimum', () => {
    const eur = [{ ...course(10_000), currency: 'EUR' as const }];
    expect(discountCart(rule({ kind: 'amount', value: 500, currency: 'PLN' }), eur)).toEqual({
      ok: false,
      code: 'not-applicable',
    });
    expect(discountCart(rule(), eur)).toEqual({ ok: true, discounts: [2_000] });
  });

  it('asks for the minimum cart value, counted over the whole cart before the discount', () => {
    const minimum = rule({ minimumAmount: 20_000, currency: 'PLN', appliesTo: 'products' });
    expect(discountCart(minimum, [course(15_000), product(4_999)])).toEqual({
      ok: false,
      code: 'below-minimum',
    });
    expect(discountCart(minimum, [course(15_000), product(5_000)])).toEqual({
      ok: true,
      discounts: [0, 1_000],
    });
  });
});

describe('a coupon’s status (mockup Coupons)', () => {
  const now = new Date('2026-12-14T12:00:00Z');
  it('is scheduled before its start, active within its window, expired from its end', () => {
    const at = (iso: string) => new Date(iso);
    expect(couponStatus({ startsAt: at('2026-12-15T00:00:00Z'), endsAt: null }, now)).toBe(
      'scheduled',
    );
    expect(couponStatus({ startsAt: at('2026-12-01T00:00:00Z'), endsAt: null }, now)).toBe(
      'active',
    );
    expect(couponStatus({ startsAt: now, endsAt: at('2026-12-14T12:00:01Z') }, now)).toBe('active');
    expect(couponStatus({ startsAt: at('2026-12-01T00:00:00Z'), endsAt: now }, now)).toBe(
      'expired',
    );
  });
});

import { describe, expect, it } from 'vitest';
import { Coupon, CouponOffer, CouponUse, couponsModule, type CouponErrorCode } from '../src/index';
import en from '../src/messages/en.json' with { type: 'json' };
import pl from '../src/messages/pl.json' with { type: 'json' };

/** Every key path of a messages tree, e.g. `errors.not-found`. */
function keysOf(tree: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(tree).flatMap(([key, value]) =>
    typeof value === 'object' && value !== null
      ? keysOf(value as Record<string, unknown>, `${prefix}${key}.`)
      : [`${prefix}${key}`],
  );
}

const CODES: Record<CouponErrorCode, true> = {
  'not-found': true,
  'code-taken': true,
  'not-active': true,
  'used-up': true,
  'used-by-you': true,
  'not-for-you': true,
  'not-applicable': true,
  'below-minimum': true,
  'invalid-offer': true,
  'unknown-item': true,
};

describe('the coupons module (ADR 0034)', () => {
  it('registers its tables with their migration and its messages', () => {
    expect(couponsModule.id).toBe('coupons');
    expect(couponsModule.dependsOn).toEqual([]);
    expect(couponsModule.entities).toEqual([Coupon, CouponUse, CouponOffer]);
    expect(couponsModule.migrations.map((migration) => migration.name)).toEqual([
      expect.stringMatching(/^Migration\d{14}CouponInit$/),
      expect.stringMatching(/^Migration\d{14}PersonalCoupon$/),
    ]);
    expect(couponsModule.messages).toEqual({ pl, en });
  });

  it('has every message in Polish and in English, one for each error', () => {
    expect(keysOf(en).sort()).toEqual(keysOf(pl).sort());
    expect(Object.keys(en.errors).sort()).toEqual(Object.keys(CODES).sort());
  });
});

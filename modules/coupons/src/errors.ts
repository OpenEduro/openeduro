import { z } from 'zod';

/**
 * - `not-found`: no such coupon (or code) on this platform (RLS hides other platforms' coupons);
 * - `code-taken`: another coupon of the platform has the code, in any case;
 * - `not-active`: the coupon has not started yet, or has ended;
 * - `used-up`: the coupon's total uses are taken (paid orders, and pending ones younger than 24 hours);
 * - `used-by-you`: the buyer (their account or their email) used it as often as one person may;
 * - `not-for-you`: the coupon is only for a list of emails, and the buyer's is not on it;
 * - `not-applicable`: nothing in the cart is paid for and named by the coupon, or the cart is in another currency;
 * - `below-minimum`: the cart is worth less than the coupon's minimum;
 * - `invalid-offer`: an offer names its own course or product, or the same item twice, or (checked by the app) an item
 *   that is not for sale, in another currency or not cheaper than its price;
 * - `unknown-item`: a chosen course or product is not the platform's (checked by the app when the coupon is saved).
 */
export type CouponErrorCode =
  | 'not-found'
  | 'code-taken'
  | 'not-active'
  | 'used-up'
  | 'used-by-you'
  | 'not-for-you'
  | 'not-applicable'
  | 'below-minimum'
  | 'invalid-offer'
  | 'unknown-item';

/** An expected refusal; screens show the module's translated text for `code` (`coupons.errors.<code>`). */
export class CouponError extends Error {
  readonly code: CouponErrorCode;

  constructor(code: CouponErrorCode) {
    super(`Coupon error: ${code}`);
    this.name = 'CouponError';
    this.code = code;
  }
}

const UUID = z.uuid();

export const isId = (id: string): boolean => UUID.safeParse(id).success;

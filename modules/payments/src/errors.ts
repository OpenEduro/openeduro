import { z } from 'zod';

/**
 * - `not-found`: no such order on this platform (RLS hides other platforms' orders);
 * - `not-ready`: the platform cannot take payments (no Stripe account, or Stripe does not allow charges yet);
 * - `not-for-sale`: the course is not published or has no price;
 * - `invalid-keys`: keys of the wrong kind, or Stripe refused them;
 * - `no-platform`: the installation has no Connect platform (STRIPE_SECRET_KEY), so a platform uses its own keys;
 * - `not-refundable`: the order is not paid, or already refunded;
 * - `invalid-refund`: a refund's amount, reason or description is not valid;
 * - `refund-too-large`: more than is left to refund (refunds Stripe has not confirmed yet count);
 * - `not-cancelable`: the order has no installments still to come;
 * - `stripe-unreachable`: Stripe did not answer.
 */
export type PaymentErrorCode =
  | 'not-found'
  | 'not-ready'
  | 'not-for-sale'
  | 'invalid-keys'
  | 'no-platform'
  | 'not-refundable'
  | 'invalid-refund'
  | 'refund-too-large'
  | 'not-cancelable'
  | 'stripe-unreachable';

/** An expected refusal; screens show their own translated text for `code`. */
export class PaymentError extends Error {
  readonly code: PaymentErrorCode;

  constructor(code: PaymentErrorCode) {
    super(`Payment error: ${code}`);
    this.name = 'PaymentError';
    this.code = code;
  }
}

const UUID = z.uuid();

/** An id from a URL or a form: anything but a UUID cannot name a row, so it is simply not found. */
export function assertId(id: string): void {
  if (!UUID.safeParse(id).success) throw new PaymentError('not-found');
}

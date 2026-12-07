import { createHmac, timingSafeEqual } from 'node:crypto';

/** Stripe signs `<timestamp>.<raw body>`; a delivery older or newer than five minutes is refused (a replay). */
const TOLERANCE_SECONDS = 300;
const HEX_SHA256 = /^[0-9a-f]{64}$/;

const sign = (body: string, secret: string, timestamp: number) =>
  createHmac('sha256', secret).update(`${timestamp}.${body}`, 'utf8').digest('hex');

/**
 * Whether a webhook's body was signed by Stripe with the endpoint's secret (invariant 11): Stripe's `Stripe-Signature`
 * scheme, `t=<seconds>,v1=<hex HMAC-SHA256>` (several `v1` while a secret is being rolled), compared in constant time.
 */
export function verifyStripeSignature(
  body: string,
  header: string | null,
  secret: string,
  now: number = Math.floor(Date.now() / 1000),
): boolean {
  if (!header) return false;
  const parts = header.split(',').map((part) => part.trim().split('='));
  const timestamp = Number(parts.find(([key]) => key === 't')?.[1]);
  if (!Number.isInteger(timestamp) || Math.abs(now - timestamp) > TOLERANCE_SECONDS) return false;
  const expected = Buffer.from(sign(body, secret, timestamp), 'hex');
  return parts.some(
    ([key, value]) =>
      key === 'v1' &&
      value !== undefined &&
      HEX_SHA256.test(value) &&
      timingSafeEqual(Buffer.from(value, 'hex'), expected),
  );
}

/** A `Stripe-Signature` header for `body`, as Stripe writes it: for tests and the e2e stub. */
export function signStripePayload(body: string, secret: string, timestamp: number): string {
  return `t=${timestamp},v1=${sign(body, secret, timestamp)}`;
}

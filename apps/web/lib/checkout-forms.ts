// Browser-safe: the checkout form imports this file, so it takes nothing from the payments module's entry point.
// The payments module checks everything again.
import { z } from 'zod';
import { errorNamed } from './course-forms';

// Mockup Checkout (PLAN 3, ADR 0030): what the buyer enters before Stripe's payment form appears, and what the page
// shows for each refusal. Messages live under `web.checkout`.

export interface CheckoutValues {
  email: string;
  name: string;
  /** At once, or in the course's installments (card only). */
  plan: 'once' | 'installments';
  /**
   * "Chcę dostać dostęp od razu i rozumiem, że tracę prawo odstąpienia…": required for digital content given at once
   * (EU consumer law).
   */
  waiver: boolean;
  /** "Akceptuję regulamin i politykę prywatności": required once the creator set either (ADR 0042). */
  terms: boolean;
  /** "Chcę dostawać nowości i oferty": optional. */
  marketing: boolean;
}
export type CheckoutField = Exclude<keyof CheckoutValues, 'marketing'>;

export type CheckoutErrorKey = 'required' | 'email' | 'maxLength' | 'plan' | 'waiver' | 'terms';
export type CheckoutErrors = Partial<
  Record<CheckoutField, { key: CheckoutErrorKey; values?: Record<string, number> }>
>;

const EMAIL_MAX = 254;
export const NAME_MAX = 120;
const EMAIL = z.email().max(EMAIL_MAX);

export function checkoutErrors(
  values: Omit<CheckoutValues, 'marketing'>,
  course: { installments: number | null; legal: boolean },
): CheckoutErrors {
  const errors: CheckoutErrors = {};
  const email = values.email.trim();
  if (email === '') errors.email = { key: 'required' };
  else if (!EMAIL.safeParse(email).success) errors.email = { key: 'email' };
  const name = values.name.trim();
  if (name === '') errors.name = { key: 'required' };
  else if (name.length > NAME_MAX) errors.name = { key: 'maxLength', values: { max: NAME_MAX } };
  if (values.plan === 'installments' && course.installments === null) errors.plan = { key: 'plan' };
  if (course.legal && !values.terms) errors.terms = { key: 'terms' };
  if (!values.waiver) errors.waiver = { key: 'waiver' };
  return errors;
}

export type CheckoutNotice =
  | 'notForSale'
  | 'notReady'
  | 'stripeUnreachable'
  /** The cart changed on the server (an item is no longer for sale): the page shows it again. */
  | 'changed'
  /** The creator changed their terms or privacy policy since the page opened (ADR 0042): accept them again. */
  | 'legalChanged'
  /** Too many checkouts started from this client or for this email (ADR 0034): later. */
  | 'tooMany'
  | 'unexpected';

/** Turns what the checkout action caught into its notice. */
export function checkoutNotice(error: unknown): CheckoutNotice {
  if (errorNamed(error, 'CartChangedError')) return 'changed';
  const code = errorNamed(error, 'PaymentError')?.code;
  if (code === 'not-for-sale') return 'notForSale';
  if (code === 'not-ready') return 'notReady';
  if (code === 'stripe-unreachable') return 'stripeUnreachable';
  return 'unexpected';
}

/** The coupons module's refusals (`coupons.errors.<code>`) a buyer may see at the coupon field as they are. */
export const COUPON_REFUSALS = [
  'not-found',
  'not-active',
  'used-up',
  'not-applicable',
  'below-minimum',
] as const;
/**
 * A refusal at the coupon field: the module's own, or `notUsable` (`web.checkout.coupon.notUsable`) for a code that is
 * not for this email or was used by this person: one neutral text, so the checkout never tells whether an email is
 * on a coupon's list or has used it.
 */
export type CouponRefusal = (typeof COUPON_REFUSALS)[number] | 'notUsable';

/** The refusal shown for a coupons module's code, or null for codes the buyer is not shown. */
export function couponRefusalOf(code: unknown): CouponRefusal | null {
  if (code === 'not-for-you' || code === 'used-by-you') return 'notUsable';
  return COUPON_REFUSALS.find((known) => known === code) ?? null;
}

/** The code of a coupon refused at the checkout's start, or null for anything else (ADR 0034). */
export function couponRefusal(error: unknown): CouponRefusal | null {
  return couponRefusalOf(errorNamed(error, 'CouponError')?.code);
}

/** The ThankYou page of an order paid at once without Stripe (a cart discounted to nothing, ADR 0034 D3). */
export function paidThankYouPath(checkoutSessionId: string): string {
  return `/thank-you?session_id=${encodeURIComponent(checkoutSessionId)}`;
}

/** The ThankYou page on the platform's address; Stripe puts the checkout session's id in place of its placeholder. */
export function thankYouUrl(platformOrigin: string): string {
  return `${platformOrigin.replace(/\/+$/, '')}/thank-you?session_id={CHECKOUT_SESSION_ID}`;
}

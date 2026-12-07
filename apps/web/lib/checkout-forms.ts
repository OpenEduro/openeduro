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
}
export type CheckoutField = keyof CheckoutValues;

export type CheckoutErrorKey = 'required' | 'email' | 'maxLength' | 'plan' | 'waiver';
export type CheckoutErrors = Partial<
  Record<CheckoutField, { key: CheckoutErrorKey; values?: Record<string, number> }>
>;

const EMAIL_MAX = 254;
const NAME_MAX = 120;
const EMAIL = z.email().max(EMAIL_MAX);

export function checkoutErrors(
  values: CheckoutValues,
  course: { installments: number | null },
): CheckoutErrors {
  const errors: CheckoutErrors = {};
  const email = values.email.trim();
  if (email === '') errors.email = { key: 'required' };
  else if (!EMAIL.safeParse(email).success) errors.email = { key: 'email' };
  const name = values.name.trim();
  if (name === '') errors.name = { key: 'required' };
  else if (name.length > NAME_MAX) errors.name = { key: 'maxLength', values: { max: NAME_MAX } };
  if (values.plan === 'installments' && course.installments === null) errors.plan = { key: 'plan' };
  if (!values.waiver) errors.waiver = { key: 'waiver' };
  return errors;
}

export type CheckoutNotice =
  | 'notForSale'
  | 'notReady'
  | 'stripeUnreachable'
  /** The cart changed on the server (an item is no longer for sale): the page shows it again. */
  | 'changed'
  | 'unexpected';

/** Turns what the checkout action caught into its notice. */
export function checkoutNotice(error: unknown): CheckoutNotice {
  const code = errorNamed(error, 'PaymentError')?.code;
  if (code === 'not-for-sale') return 'notForSale';
  if (code === 'not-ready') return 'notReady';
  if (code === 'stripe-unreachable') return 'stripeUnreachable';
  return 'unexpected';
}

/** The ThankYou page on the platform's address; Stripe puts the checkout session's id in place of its placeholder. */
export function thankYouUrl(platformOrigin: string): string {
  return `${platformOrigin.replace(/\/+$/, '')}/thank-you?session_id={CHECKOUT_SESSION_ID}`;
}

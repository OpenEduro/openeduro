// Browser-safe: the payment settings form imports this file, so it takes nothing from the payments module's entry
// point (which loads the database layer). The module checks the keys again, with Stripe.
import { errorNamed } from './course-forms';

// Mockup SettingsPayments (PLAN 3, ADR 0030): a platform's own Stripe keys (an installation without a Connect
// platform) and what the settings show for each refusal of the payments module. Messages live under
// `web.settings.payments`.

/** The payment settings (mockup SettingsPayments). */
export const PAYMENT_SETTINGS_PATH = '/admin/settings/payments';

export interface StripeKeysValues {
  secretKey: string;
  publishableKey: string;
  webhookSecret: string;
}
export type StripeKeysField = keyof StripeKeysValues;

export type StripeKeysErrorKey =
  'required' | 'secretKey' | 'publishableKey' | 'webhookSecret' | 'keyModes' | 'keysRejected';
export type StripeKeysErrors = Partial<Record<StripeKeysField, { key: StripeKeysErrorKey }>>;

const FORMATS: Record<StripeKeysField, RegExp> = {
  secretKey: /^sk_(test|live)_[A-Za-z0-9]{8,247}$/,
  publishableKey: /^pk_(test|live)_[A-Za-z0-9]{8,247}$/,
  webhookSecret: /^whsec_[A-Za-z0-9]{8,247}$/,
};

/** `test` or `live`, from a key's prefix. */
const modeOf = (key: string) => key.trim().slice(3, 7);

export function stripeKeysErrors(values: StripeKeysValues): StripeKeysErrors {
  const errors: StripeKeysErrors = {};
  for (const field of ['secretKey', 'publishableKey', 'webhookSecret'] as const) {
    const value = values[field].trim();
    if (value === '') errors[field] = { key: 'required' };
    else if (!FORMATS[field].test(value)) errors[field] = { key: field };
  }
  if (
    !errors.secretKey &&
    !errors.publishableKey &&
    modeOf(values.secretKey) !== modeOf(values.publishableKey)
  ) {
    errors.publishableKey = { key: 'keyModes' };
  }
  return errors;
}

/** Notices of the payment settings; the page reads them back from its address after Stripe's onboarding link. */
const NOTICES = ['stripeUnreachable', 'noPlatform', 'linked', 'unexpected'] as const;
export type PaymentNotice = (typeof NOTICES)[number];

export type PaymentFailure =
  { kind: 'fields'; fields: StripeKeysErrors } | { kind: 'notice'; notice: PaymentNotice };

/** Turns what a payments action caught into its view. */
export function paymentFailure(error: unknown): PaymentFailure {
  const code = errorNamed(error, 'PaymentError')?.code;
  if (code === 'invalid-keys') {
    return { kind: 'fields', fields: { secretKey: { key: 'keysRejected' } } };
  }
  if (code === 'stripe-unreachable') return { kind: 'notice', notice: 'stripeUnreachable' };
  if (code === 'no-platform') return { kind: 'notice', notice: 'noPlatform' };
  // The platform is linked through Connect (own keys would leave its orders behind), or the other way round.
  if (code === 'not-ready') return { kind: 'notice', notice: 'linked' };
  return { kind: 'notice', notice: 'unexpected' };
}

/** A notice named in the settings page's address, or null for anything else. */
export function paymentNoticeOf(value: string | string[] | undefined): PaymentNotice | null {
  const text = Array.isArray(value) ? value[0] : value;
  return NOTICES.find((notice) => notice === text) ?? null;
}

/** Where Stripe sends a platform's own-keys events (ADR 0030): the creator pastes it into Stripe's dashboard. */
export function stripeWebhookUrl(appUrl: string, tenantId: string): string {
  return `${appUrl.replace(/\/+$/, '')}/api/webhooks/stripe/${tenantId}`;
}

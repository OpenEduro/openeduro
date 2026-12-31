import {
  paymentSettings,
  refreshPaymentAccount,
  stripeGatewayFromEnv,
  type PaymentDeps,
  type PaymentSettings,
} from '@openeduro/payments';
import { secretBoxFromEnv, type TenantContext } from '@openeduro/platform';

// Kept on globalThis like the database: Next.js re-evaluates modules on hot reload.
const store = globalThis as typeof globalThis & { openeduroPayments?: PaymentDeps };

/**
 * What the payments module needs (ADR 0030): the Stripe gateway (the installation's Connect platform when
 * STRIPE_SECRET_KEY is set) and ENCRYPTION_KEY's box for a platform's own keys. Created on first use.
 */
export function getPaymentDeps(): PaymentDeps {
  store.openeduroPayments ??= { ...stripeGatewayFromEnv(), box: secretBoxFromEnv() };
  return store.openeduroPayments;
}

/** The installation's publishable key, for checkouts on connected accounts; null without a Connect platform. */
export function platformPublishableKey(): string | null {
  return process.env.STRIPE_PUBLISHABLE_KEY?.trim() || null;
}

/**
 * The e2e Stripe stub's address (apps/web/e2e/stubs/stripe.ts), or null against Stripe itself. `stripeGatewayFromEnv`
 * only accepts a loopback STRIPE_API_URL, so a deployed app never has one: the checkout then pays through the stub,
 * because Stripe.js cannot load offline (ADR 0030).
 */
export function stripeStubUrl(): string | null {
  const url = process.env.STRIPE_API_URL;
  if (!url) return null;
  getPaymentDeps();
  return new URL(url).origin;
}

/**
 * The platform's payment settings for the screens that show them. Until the account takes real payments, they are read
 * from Stripe again (the creator comes back from Stripe's onboarding to these screens); when Stripe does not answer,
 * the screen opens with the state it knew.
 */
export async function currentPaymentSettings(context: TenantContext): Promise<PaymentSettings> {
  const saved = await paymentSettings(context);
  // With test keys Stripe may activate the account, or the creator a method, without an event (ADR 0051).
  if (!saved.mode || (saved.state === 'connected' && !saved.testMode)) return saved;
  return refreshPaymentAccount(context, getPaymentDeps()).catch(() => saved);
}

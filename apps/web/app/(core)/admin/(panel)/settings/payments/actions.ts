'use server';

import { withTenant } from '@openeduro/db';
import { connectStripe, saveStripeKeys } from '@openeduro/payments';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { getOrm } from '../../../../../../lib/db';
import {
  PAYMENT_SETTINGS_PATH,
  paymentFailure,
  stripeKeysErrors,
  type PaymentFailure,
  type PaymentNotice,
} from '../../../../../../lib/payment-forms';
import { getPaymentDeps } from '../../../../../../lib/payments';
import { managedPlatform, requirePlatform } from '../../../../../../lib/platform';

const ONBOARDING_STEP_PATH = '/admin/onboarding?step=payments';

/** Where Stripe's onboarding sends the creator back: the screen they started it from. */
function backPath(from: FormDataEntryValue | null): string {
  return from === 'onboarding' ? ONBOARDING_STEP_PATH : PAYMENT_SETTINGS_PATH;
}

function withNotice(path: string, notice: PaymentNotice): string {
  const url = new URL(path, 'http://panel');
  url.searchParams.set('notice', notice);
  return `${url.pathname}${url.search}`;
}

/**
 * "Połącz Stripe" (mockups SettingsPayments and Onboarding, ADR 0030), for owners and admins: the platform's account
 * under the installation's Connect platform, created the first time, then Stripe's onboarding. Stripe sends the
 * creator back to the screen they came from, which reads the account's state again.
 */
export async function connectStripeAction(form: FormData): Promise<void> {
  const back = backPath(form.get('from'));
  const { session } = await requirePlatform();
  const tenantId = await managedPlatform();
  if (!tenantId) redirect(withNotice(back, 'unexpected'));
  const appUrl = (process.env.BETTER_AUTH_URL ?? '').replace(/\/+$/, '');
  let link: string | null;
  try {
    link = await withTenant(await getOrm(), tenantId, (em) =>
      connectStripe({ em, tenantId }, getPaymentDeps(), {
        email: session.user.email,
        returnUrl: `${appUrl}${back}`,
        refreshUrl: `${appUrl}${back}`,
      }),
    );
  } catch (error) {
    const failure = paymentFailure(error);
    const notice = failure.kind === 'notice' ? failure.notice : 'unexpected';
    if (notice === 'unexpected') {
      console.error('Linking Stripe failed:', error instanceof Error ? error.name : 'unknown');
    }
    redirect(withNotice(back, notice));
  }
  // The account is kept; Stripe gave no onboarding link now.
  redirect(link ?? withNotice(back, 'stripeUnreachable'));
}

export type StripeKeysResult = { ok: true } | { ok: false; failure: PaymentFailure };

const KEY = z.string().max(300);
const KEYS = z.object({ secretKey: KEY, publishableKey: KEY, webhookSecret: KEY });
const UNEXPECTED: StripeKeysResult = {
  ok: false,
  failure: { kind: 'notice', notice: 'unexpected' },
};

/**
 * "Zapisz klucze" (mockup SettingsPayments, ADR 0030): a platform's own Stripe keys when the installation has no
 * Connect platform, checked with Stripe and sealed by the payments module. For owners and admins.
 */
export async function saveStripeKeysAction(values: unknown): Promise<StripeKeysResult> {
  const tenantId = await managedPlatform();
  const input = KEYS.safeParse(values);
  if (!tenantId || !input.success) return UNEXPECTED;
  const fields = stripeKeysErrors(input.data);
  if (Object.keys(fields).length > 0) return { ok: false, failure: { kind: 'fields', fields } };
  try {
    await withTenant(await getOrm(), tenantId, (em) =>
      saveStripeKeys({ em, tenantId }, getPaymentDeps(), input.data),
    );
    revalidatePath(PAYMENT_SETTINGS_PATH);
    return { ok: true };
  } catch (error) {
    const failure = paymentFailure(error);
    if (failure.kind === 'notice' && failure.notice === 'unexpected') {
      // The kind only: the request held the creator's keys (invariant 11).
      console.error('Saving Stripe keys failed:', error instanceof Error ? error.name : 'unknown');
    }
    return { ok: false, failure };
  }
}

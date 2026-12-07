'use server';

import { coursePrice } from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import { startCourseCheckout } from '@openeduro/payments';
import { z } from 'zod';
import { getAuth } from '../../../../../lib/auth';
import {
  checkoutErrors,
  checkoutNotice,
  thankYouUrl,
  type CheckoutErrors,
  type CheckoutNotice,
} from '../../../../../lib/checkout-forms';
import { getOrm } from '../../../../../lib/db';
import { courseBySlug } from '../../../../../lib/learning';
import { getPaymentDeps, platformPublishableKey, stripeStubUrl } from '../../../../../lib/payments';
import { studentPlatform } from '../../../../../lib/student-platform';

/** What the browser needs to show Stripe's payment form for the started order. */
export interface PaymentStart {
  checkoutSessionId: string;
  clientSecret: string;
  publishableKey: string;
  /** The creator's connected account the payment runs on; null with the platform's own keys. */
  stripeAccount: string | null;
  total: number;
  currency: string;
  /** 1 for a payment at once; the number of monthly installments otherwise (the first is paid now). */
  installments: number;
  /** The e2e Stripe stub (only with a loopback STRIPE_API_URL): the page pays through it instead of Stripe.js. */
  stubUrl: string | null;
}

export type CheckoutStart =
  | { ok: true; payment: PaymentStart }
  | { ok: false; fields: CheckoutErrors }
  | { ok: false; notice: CheckoutNotice };

// What the form sends. Server actions are public endpoints: anything of another shape gets the generic failure.
const VALUES = z.object({
  email: z.string().max(400),
  name: z.string().max(400),
  plan: z.enum(['once', 'installments']),
  waiver: z.boolean(),
});
const SLUG = z.string().max(200);

/**
 * "Dalej" on mockup Checkout (PLAN 3, ADR 0030): the buyer becomes a student of the platform the address serves (a
 * new account, or their own), and the payments module starts the order with Stripe. Anyone may buy, so nothing here
 * tells whether the email already had an account (ADR 0028).
 */
export async function startCheckoutAction(slug: unknown, values: unknown): Promise<CheckoutStart> {
  const course = SLUG.safeParse(slug);
  const input = VALUES.safeParse(values);
  if (!course.success || !input.success) return { ok: false, notice: 'unexpected' };
  const area = await studentPlatform();
  if (area.closed) return { ok: false, notice: 'notForSale' };
  const tenantId = area.platform.id;
  const orm = await getOrm();
  try {
    const sale = await withTenant(orm, tenantId, async (em) => {
      const found = await courseBySlug({ em, tenantId }, course.data);
      return found ? coursePrice({ em, tenantId }, found.id) : null;
    });
    if (!sale?.price) return { ok: false, notice: 'notForSale' };
    const fields = checkoutErrors(input.data, { installments: sale.price.installments });
    if (Object.keys(fields).length > 0) return { ok: false, fields };

    const auth = getAuth();
    const email = input.data.email.trim().toLowerCase();
    const { userId } = await auth.ensureStudent(tenantId, email);
    const installments = input.data.plan === 'installments' ? (sale.price.installments ?? 1) : 1;
    const started = await withTenant(orm, tenantId, (em) =>
      startCourseCheckout({ em, tenantId }, getPaymentDeps(), {
        courseId: sale.courseId,
        buyer: { userId, email, name: input.data.name.trim() },
        installments,
        returnUrl: thankYouUrl(auth.studentAreaOrigin(area.platform)),
      }),
    );
    const publishableKey = started.publishableKey ?? platformPublishableKey();
    if (!publishableKey || !started.clientSecret) return { ok: false, notice: 'notReady' };
    return {
      ok: true,
      payment: {
        checkoutSessionId: started.checkoutSessionId,
        clientSecret: started.clientSecret,
        publishableKey,
        stripeAccount: started.stripeAccount,
        total: started.total,
        currency: started.currency,
        installments,
        stubUrl: stripeStubUrl(),
      },
    };
  } catch (error) {
    const notice = checkoutNotice(error);
    if (notice === 'unexpected') {
      // The kind only: the request held the buyer's details (invariant 11).
      console.error('Starting a checkout failed:', error instanceof Error ? error.name : 'unknown');
    }
    return { ok: false, notice };
  }
}

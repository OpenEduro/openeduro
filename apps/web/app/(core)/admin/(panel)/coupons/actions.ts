'use server';

import { createCouponForPlatform } from '@openeduro/app';
import { endCoupon } from '@openeduro/coupons';
import { withTenant } from '@openeduro/db';
import type { TenantContext } from '@openeduro/platform';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import {
  couponErrors,
  couponFailure,
  couponPayload,
  type CouponFailure,
} from '../../../../../lib/coupon-forms';
import { getOrm } from '../../../../../lib/db';
import { managedPlatform, platformProfile, platformTimeZone } from '../../../../../lib/platform';

// Server actions of the Coupons screen (PLAN 3, mockup Coupons, ADR 0034): they check who asks and the shape of what
// the client sent, call the coupons composition in the tenant's transaction and answer in a form the screen can show.
// No business rules live here. Coupons are managed by the platform's owners and admins only.

export type CouponActionResult = { ok: true } | { ok: false; failure: CouponFailure };

const UNEXPECTED: CouponActionResult = {
  ok: false,
  failure: { kind: 'notice', notice: 'unexpected' },
};

// Server actions are public endpoints: anything of another shape gets the generic failure.
const TEXT = z.string().max(100);
const ITEM = z.object({ kind: z.enum(['course', 'product']), refId: z.string().max(64) });
const DAY = z.union([z.literal(''), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]);
const VALUES = z.object({
  code: TEXT,
  kind: z.enum(['percent', 'amount']),
  value: TEXT,
  currency: z.enum(['PLN', 'EUR']),
  appliesTo: z.enum(['all', 'courses', 'products', 'items']),
  items: z.array(ITEM).max(100),
  audience: z.enum(['everyone', 'emails']),
  // 100 emails of 254 characters with separators.
  emails: z.string().max(30_000),
  startsAt: DAY,
  endsAt: DAY,
  usesMax: TEXT,
  perPerson: TEXT,
  minimumAmount: TEXT,
});

async function inCoupons(
  tenantId: string,
  work: (context: TenantContext) => Promise<unknown>,
): Promise<CouponActionResult> {
  try {
    await withTenant(await getOrm(), tenantId, (em) => work({ em, tenantId }));
    revalidatePath('/admin/coupons');
    return { ok: true };
  } catch (error) {
    const failure = couponFailure(error);
    if (failure.kind === 'notice' && failure.notice === 'unexpected') {
      console.error('A coupons action failed:', error instanceof Error ? error.name : 'unknown');
    }
    return { ok: false, failure };
  }
}

/** "Utwórz kupon" (mockup Coupons): checked like the dialog does, then by the coupons module. */
export async function createCouponAction(values: unknown): Promise<CouponActionResult> {
  const tenantId = await managedPlatform();
  const input = VALUES.safeParse(values);
  if (!tenantId || !input.success) return UNEXPECTED;
  const fields = couponErrors(input.data);
  if (Object.keys(fields).length > 0) return { ok: false, failure: { kind: 'fields', fields } };
  const timeZone = platformTimeZone(await platformProfile(tenantId));
  return inCoupons(tenantId, (context) =>
    createCouponForPlatform(context, couponPayload(input.data, timeZone)),
  );
}

/** "Zakończ teraz", after its confirmation: the coupon takes no more uses. */
export async function endCouponAction(couponId: unknown): Promise<CouponActionResult> {
  const tenantId = await managedPlatform();
  const id = z.string().max(64).safeParse(couponId);
  if (!tenantId || !id.success) return UNEXPECTED;
  return inCoupons(tenantId, (context) => endCoupon(context, id.data));
}

'use server';

import { withTenant } from '@openeduro/db';
import { cancelPlan } from '@openeduro/payments';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { getBus } from '../../../../../lib/bus';
import { getOrm } from '../../../../../lib/db';
import { ORDERS_PATH } from '../../../../../lib/order-forms';
import { getPaymentDeps } from '../../../../../lib/payments';
import { PLANS_PATH, cancelFailure, type CancelNotice } from '../../../../../lib/plan-forms';
import { managedPlatform, requirePlatform } from '../../../../../lib/platform';

export type CancelPlanResult = { ok: true } | { ok: false; notice: CancelNotice };

// Server actions are public endpoints: anything of another shape gets the generic failure.
const INPUT = z.object({ orderId: z.uuid(), closeAccess: z.boolean(), confirm: z.literal(true) });

/** "Anuluj raty" (ADR 0039): for owners and admins only, like a refund. */
export async function cancelPlanAction(values: unknown): Promise<CancelPlanResult> {
  const tenantId = await managedPlatform();
  const input = INPUT.safeParse(values);
  if (!tenantId || !input.success) return { ok: false, notice: 'unexpected' };
  const { orderId, closeAccess } = input.data;
  const { session } = await requirePlatform();
  const events = await getBus();
  try {
    await withTenant(await getOrm(), tenantId, (em) =>
      cancelPlan({ em, tenantId }, getPaymentDeps(), events, orderId, {
        closeAccess,
        canceledBy: session.user.id,
      }),
    );
  } catch (error) {
    const notice = cancelFailure(error);
    if (notice === 'unexpected') {
      console.error('Cancelling a plan failed:', error instanceof Error ? error.name : 'unknown');
    }
    return { ok: false, notice };
  }
  revalidatePath(PLANS_PATH);
  revalidatePath(`${ORDERS_PATH}/${orderId}`);
  return { ok: true };
}

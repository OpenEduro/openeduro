'use server';

import { withTenant } from '@openeduro/db';
import { orderPayments, refundOrder } from '@openeduro/payments';
import { REFUND_REASONS } from '@openeduro/payments/rules';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { getOrm } from '../../../../../../lib/db';
import {
  ORDERS_PATH,
  refundErrors,
  refundFailure,
  refundPayload,
  type RefundFieldErrors,
  type RefundNotice,
} from '../../../../../../lib/order-forms';
import { managedPlatform, requirePlatform } from '../../../../../../lib/platform';
import { getPaymentDeps } from '../../../../../../lib/payments';

// Server action of mockup OrderDetail (PLAN 3, ADR 0037): it checks who asks and the shape of what the client sent,
// calls payments' `refundOrder` in the tenant's transaction and answers in a form the dialog can show. Owners and
// admins only, like the platform's settings.

export type RefundActionResult =
  { ok: true } | { ok: false; fields: RefundFieldErrors } | { ok: false; notice: RefundNotice };

const UNEXPECTED: RefundActionResult = { ok: false, notice: 'unexpected' };

// Server actions are public endpoints: anything of another shape gets the generic failure.
const VALUES = z.object({
  amount: z.string().max(20),
  reason: z.union([z.literal(''), z.enum(REFUND_REASONS)]),
  note: z.string().max(2_000),
  closeAccess: z.boolean(),
  confirm: z.boolean(),
});

/** "Zwróć środki", checked like the dialog does against what is left now, then by payments. */
export async function refundOrderAction(
  orderId: unknown,
  values: unknown,
): Promise<RefundActionResult> {
  const tenantId = await managedPlatform();
  const id = z.uuid().safeParse(orderId);
  const input = VALUES.safeParse(values);
  if (!tenantId || !id.success || !input.success) return UNEXPECTED;
  const { session } = await requirePlatform();
  try {
    const result = await withTenant(await getOrm(), tenantId, async (em) => {
      const context = { em, tenantId };
      const payments = await orderPayments(context, id.data);
      if (!payments || payments.refundable <= 0)
        return { ok: false, notice: 'not-refundable' } as const;
      const fields = refundErrors(input.data, payments.refundable);
      if (Object.keys(fields).length > 0) return { ok: false, fields } as const;
      await refundOrder(context, getPaymentDeps(), id.data, {
        ...refundPayload(input.data, payments.refundable),
        requestedBy: session.user.id,
      });
      return { ok: true } as const;
    });
    if (result.ok) {
      revalidatePath(ORDERS_PATH);
      revalidatePath(`${ORDERS_PATH}/${id.data}`);
    }
    return result;
  } catch (error) {
    const notice = refundFailure(error);
    if (notice === 'unexpected') {
      console.error('A refund failed:', error instanceof Error ? error.name : 'unknown');
    }
    return { ok: false, notice };
  }
}

'use server';

import { withTenant } from '@openeduro/db';
import { overduePayUrl } from '@openeduro/payments';
import { z } from 'zod';
import { getOrm } from '../../../../lib/db';
import { currentLearner } from '../../../../lib/learning';
import { getPaymentDeps } from '../../../../lib/payments';

/**
 * "Zapłać ratę": Stripe's page for the unpaid installment of the signed-in student's own order (ADR 0041). `paid` when
 * nothing is unpaid any more.
 */
export async function payInstallmentAction(
  orderId: unknown,
): Promise<{ url: string } | { failure: 'paid' | 'unexpected' }> {
  const id = z.uuid().safeParse(orderId);
  const learner = await currentLearner();
  if (!id.success || !learner) return { failure: 'unexpected' };
  const tenantId = learner.area.platform.id;
  try {
    const url = await withTenant(await getOrm(), tenantId, (em) =>
      overduePayUrl({ em, tenantId }, getPaymentDeps(), {
        orderId: id.data,
        buyerUserId: learner.user.id,
      }),
    );
    return url ? { url } : { failure: 'paid' };
  } catch (error) {
    console.error(
      'Finding an installment to pay failed:',
      error instanceof Error ? error.name : 'unknown',
    );
    return { failure: 'unexpected' };
  }
}

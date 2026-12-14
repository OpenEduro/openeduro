import { couponUsePaid, returnCouponUse } from '@openeduro/coupons';
import { getOrder, orderPaid, orderRefunded } from '@openeduro/payments';
import { defineModule, on, type ModuleDefinition } from '@openeduro/platform';

/**
 * Coupon uses follow their orders (PLAN 3, ADR 0034 D4): a paid order's use counts for good, and a whole refund gives
 * it back (a part refund keeps it). Composed here, so neither coupons nor payments depends on the other. The jobs read
 * the order again and only move a use forward, so a repeated or late job changes nothing.
 */
export function couponUsesModule(): ModuleDefinition {
  return defineModule({
    id: 'coupon-uses',
    version: '1.0.0',
    dependsOn: ['payments', 'coupons'],
    listens: [
      on(orderPaid, 'job', ({ orderId }, context) => couponUsePaid(context, orderId)),
      on(orderRefunded, 'job', async ({ orderId }, context) => {
        // An order the platform no longer has (its deletion runs): nothing to follow.
        const order = await getOrder(context, orderId);
        if (order?.status === 'refunded') await returnCouponUse(context, orderId);
      }),
    ],
  });
}

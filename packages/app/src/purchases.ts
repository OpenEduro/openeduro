import { followPurchase } from '@openeduro/enrolments';
import {
  PaymentError,
  orderCanceled,
  orderPaid,
  orderRefunded,
  purchasedItems,
} from '@openeduro/payments';
import {
  defineModule,
  on,
  type EventBus,
  type ModuleDefinition,
  type TenantContext,
} from '@openeduro/platform';

/**
 * Courses follow their orders (ADR 0030): a paid order opens its courses to the buyer, and a refunded one or an
 * installment plan given up closes them, unless another of the buyer's orders still pays. Composed here, so neither
 * enrolments nor payments depends on the other. The jobs read the order again each time, so a repeated or late job
 * leaves the access as the orders are.
 */
export function purchaseAccessModule({
  events,
}: {
  events: () => Promise<EventBus>;
}): ModuleDefinition {
  const follow = async ({ orderId }: { orderId: string }, context: TenantContext) => {
    const items = await purchasedItems(context, orderId).catch((error: unknown) => {
      // An order the platform no longer has (its deletion runs): nothing to follow.
      if (error instanceof PaymentError && error.code === 'not-found') return [];
      throw error;
    });
    if (items.length === 0) return;
    const bus = await events();
    for (const { kind, refId, userId, paidAt } of items) {
      if (kind === 'course')
        await followPurchase(context, bus, { courseId: refId, userId, paidAt });
    }
  };
  return defineModule({
    id: 'purchase-access',
    version: '1.0.0',
    dependsOn: ['enrolments', 'payments'],
    listens: [
      on(orderPaid, 'job', follow),
      on(orderRefunded, 'job', follow),
      on(orderCanceled, 'job', follow),
    ],
  });
}

import { followPurchase } from '@openeduro/enrolments';
import {
  PaymentError,
  accessChanged,
  orderCanceled,
  orderPaid,
  orderRefunded,
  paidAtFor,
  purchasedItems,
} from '@openeduro/payments';
import { bundlesContaining, followProductPurchase, productSale } from '@openeduro/products';
import {
  defineModule,
  on,
  type EventBus,
  type ModuleDefinition,
  type TenantContext,
} from '@openeduro/platform';

/**
 * When the buyer last paid for a course with an order that still pays: bought on its own, or in a bundle
 * (ADR 0032). A refund of one closes the course only if nothing else pays for it.
 */
export async function coursePaidAt(
  context: TenantContext,
  courseId: string,
  userId: string,
): Promise<Date | null> {
  const bundles = await bundlesContaining(context, { kind: 'course', refId: courseId });
  return paidAtFor(context, userId, [
    { kind: 'course', refId: courseId },
    ...bundles.map((refId) => ({ kind: 'product', refId })),
  ]);
}

/**
 * Courses follow their orders (ADR 0030): a paid order opens its courses to the buyer, and a refunded one or an
 * installment plan given up or unpaid for too long closes them, unless another of the buyer's orders still pays. Composed here, so neither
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
      if (kind === 'course') {
        await followPurchase(context, bus, {
          courseId: refId,
          userId,
          paidAt: await coursePaidAt(context, refId, userId),
        });
        continue;
      }
      if (kind !== 'product') continue;
      // A product's files open through its own access; a bundle's courses through enrolments.
      await followProductPurchase(context, bus, { productId: refId, userId, paidAt });
      const courses = (await productSale(context, refId))?.items ?? [];
      for (const item of courses.filter((entry) => entry.kind === 'course')) {
        await followPurchase(context, bus, {
          courseId: item.refId,
          userId,
          paidAt: await coursePaidAt(context, item.refId, userId),
        });
      }
    }
  };
  return defineModule({
    id: 'purchase-access',
    version: '1.0.0',
    dependsOn: ['enrolments', 'payments', 'products'],
    listens: [
      on(orderPaid, 'job', follow),
      on(orderRefunded, 'job', follow),
      on(orderCanceled, 'job', follow),
      // An installment unpaid for too long, or paid after all (ADR 0039).
      on(accessChanged, 'job', follow),
    ],
  });
}

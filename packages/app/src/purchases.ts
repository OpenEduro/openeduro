import type { Auth } from '@openeduro/auth';
import { followPurchase } from '@openeduro/enrolments';
import {
  PaymentError,
  accessChanged,
  getOrder,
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
 * leaves the access as the orders are. A buyer who deleted their account keeps the order but gets nothing back
 * (ADR 0041), whatever happens to the order later.
 */
export function purchaseAccessModule({
  events,
  auth,
}: {
  events: () => Promise<EventBus>;
  auth: () => Pick<Auth, 'memberRole' | 'nameNewStudent'>;
}): ModuleDefinition {
  const follow = async ({ orderId }: { orderId: string }, context: TenantContext) => {
    const items = await purchasedItems(context, orderId).catch((error: unknown) => {
      // An order the platform no longer has (its deletion runs): nothing to follow.
      if (error instanceof PaymentError && error.code === 'not-found') return [];
      throw error;
    });
    const [first] = items;
    // One order, one buyer.
    if (!first || !(await auth().memberRole(context.tenantId, first.userId))) return;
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
      on(orderPaid, 'job', async (payload, context) => {
        // Before the access: its email greets the buyer by this name. An order for nothing proves nothing about who
        // typed the address.
        const order = await getOrder(context, payload.orderId);
        if (
          order &&
          order.total > 0 &&
          (await auth().memberRole(context.tenantId, order.buyer.userId))
        ) {
          await auth().nameNewStudent(order.buyer.userId, order.buyer.name);
        }
        await follow(payload, context);
      }),
      on(orderRefunded, 'job', follow),
      on(orderCanceled, 'job', follow),
      // An installment unpaid for too long, or paid after all (ADR 0039).
      on(accessChanged, 'job', follow),
    ],
  });
}

import { refundEmail } from '@openeduro/email';
import { INVOICING_PROVIDER_NAMES, orderDocuments } from '@openeduro/invoicing';
import {
  getOrder,
  markRefundNotified,
  orderRefunded,
  refundsToNotify,
  type OrderDetail,
  type RefundRecord,
} from '@openeduro/payments';
import { defineModule, on, type ModuleDefinition, type TenantContext } from '@openeduro/platform';
import type { ConfirmationAuth } from './order-confirmation';
import { studentBrand } from './student-brand';

/** The order's invoice or bill and the service that corrects it, when it has one (ADR 0033). */
async function correctedDocument(context: TenantContext, orderId: string) {
  const documents = (await orderDocuments(context, [orderId])).get(orderId) ?? [];
  const original = documents.find(
    (document) => document.sequence === 0 && document.status !== 'failed',
  );
  if (!original || original.kind === 'correction') return null;
  return { document: original.kind, service: INVOICING_PROVIDER_NAMES[original.provider] };
}

/**
 * Whether the buyer's access closed with the refund: asked for, closed by an earlier refund or a lost dispute, or refunded whole. A refund
 * of everything that failed in part was not whole, so the order says it.
 */
const accessClosed = (order: OrderDetail, refund: RefundRecord) =>
  (refund.closeAccess && refund.failed === 0) ||
  order.accessClosed ||
  order.disputeLostAt !== null ||
  order.status === 'refunded';

/**
 * The refund email (ADR 0037): once per refund Stripe confirmed, asked in the panel or made in Stripe's dashboard,
 * from the job of `payments.order-refunded`. A job tells one refund, the oldest not told yet, and marks it in its own
 * transaction: a failed send rolls back only that mark and the job is retried, so no refund is sent twice. Every
 * refund Stripe confirms comes with its own event, so each is told by one of the jobs; the row is locked, so two jobs
 * at once never tell the same refund.
 */
export function refundNoticeModule({ auth }: { auth: () => ConfirmationAuth }): ModuleDefinition {
  return defineModule({
    id: 'refund-notice',
    version: '1.0.0',
    dependsOn: ['organization', 'payments', 'invoicing'],
    listens: [
      on(orderRefunded, 'job', async ({ orderId }, context) => {
        const [refund] = await refundsToNotify(context, orderId);
        const order = refund ? await getOrder(context, orderId) : null;
        if (!refund || !order) return;
        const invoice = await correctedDocument(context, orderId);
        const brand = await studentBrand(context);
        await markRefundNotified(context, refund.id);
        await auth().sendToStudent({
          organizationId: context.tenantId,
          userId: order.buyer.userId,
          brand,
          build: (recipient) =>
            refundEmail({
              locale: recipient.locale,
              to: recipient.to,
              brand: recipient.brand,
              name: recipient.name,
              number: order.number,
              currency: order.currency,
              amount: refund.confirmed,
              accessClosed: accessClosed(order, refund),
              invoice,
            }),
        });
      }),
    ],
  });
}

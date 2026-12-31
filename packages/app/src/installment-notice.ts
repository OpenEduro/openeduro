import { installmentOverdueEmail, installmentsCanceledEmail } from '@openeduro/email';
import { getProfile } from '@openeduro/organization';
import {
  getOrder,
  installmentOverdue,
  orderCanceled,
  overdueNotice,
  type PaymentDeps,
  STOPPED_BY_DISPUTE,
  STOPPED_BY_REFUND,
} from '@openeduro/payments';
import { defineModule, on, type ModuleDefinition } from '@openeduro/platform';
import type { ConfirmationAuth } from './order-confirmation';
import { studentBrand } from './student-brand';

/** Plans stopped with a refund or a lost dispute, not by a person of the team. */
const STOPPED_BY_PAYMENTS = new Set([STOPPED_BY_REFUND, STOPPED_BY_DISPUTE]);

/**
 * The emails about installments (ADR 0039): an unpaid one, when it fails and again before access is suspended, and a
 * plan the creator cancelled. Payments say whether there is something to tell and mark it as told in the job's
 * transaction, so a failed send is tried again and nothing is told twice.
 */
export function installmentNoticeModule({
  auth,
  payments,
}: {
  auth: () => ConfirmationAuth;
  payments: () => PaymentDeps;
}): ModuleDefinition {
  return defineModule({
    id: 'installment-notice',
    version: '1.0.0',
    dependsOn: ['organization', 'payments'],
    listens: [
      on(installmentOverdue, 'job', async ({ orderId }, context) => {
        const notice = await overdueNotice(context, payments(), orderId);
        if (!notice) return;
        const { kind, order, amount, payUrl, suspendedAt, suspended } = notice;
        const { timeZone } = await getProfile(context);
        await auth().sendToStudent({
          organizationId: context.tenantId,
          userId: order.buyer.userId,
          brand: await studentBrand(context),
          build: ({ locale, to, brand, name }) =>
            installmentOverdueEmail({
              locale,
              to,
              brand,
              name,
              kind,
              number: order.number,
              items: order.items.map((item) => item.title),
              currency: order.currency,
              amount,
              suspendedAt,
              suspended,
              timeZone: timeZone ?? 'UTC',
              url: payUrl,
            }),
        });
      }),
      on(orderCanceled, 'job', async ({ orderId }, context) => {
        const order = await getOrder(context, orderId);
        // A plan Stripe gave up on ends without an email of ours: the student was told of the unpaid installment.
        // A plan stopped with a refund: the refund email tells of it. With a lost dispute (ADR 0048): the bank did.
        if (!order?.canceledBy || STOPPED_BY_PAYMENTS.has(order.canceledBy)) return;
        await auth().sendToStudent({
          organizationId: context.tenantId,
          userId: order.buyer.userId,
          brand: await studentBrand(context),
          build: ({ locale, to, brand, name }) =>
            installmentsCanceledEmail({
              locale,
              to,
              brand,
              name,
              number: order.number,
              items: order.items.map((item) => item.title),
              accessClosed: order.accessClosed,
            }),
        });
      }),
    ],
  });
}

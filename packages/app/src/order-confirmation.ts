import type { Auth } from '@openeduro/auth';
import { orderConsents } from '@openeduro/consents';
import { orderConfirmationEmail } from '@openeduro/email';
import { orderDocumentPlan } from '@openeduro/invoicing';
import { getSeller } from '@openeduro/organization';
import { getOrder, orderPaid, type OrderDetail } from '@openeduro/payments';
import { installmentAmounts } from '@openeduro/payments/rules';
import { defineModule, on, type ModuleDefinition, type TenantContext } from '@openeduro/platform';
import { getProduct } from '@openeduro/products';
import { studentBrand } from './student-brand';

/** What the confirmation needs of auth: sending a student an email built for them. */
export type ConfirmationAuth = Pick<Auth, 'sendToStudent'>;

/** Each item's kind as the email names it: a course, or a product's own kind (a file or a bundle). */
async function itemKinds(context: TenantContext, order: OrderDetail): Promise<string[]> {
  const kinds: string[] = [];
  for (const item of order.items) {
    if (item.kind !== 'product') {
      kinds.push(item.kind);
      continue;
    }
    kinds.push((await getProduct(context, item.refId))?.kind ?? item.kind);
  }
  return kinds;
}

/**
 * The order confirmation (PLAN 3 transactional emails, ADR 0036, mockup EmailReceipt): once per paid order, as
 * `payments.order-paid` comes once when an order becomes paid (an installment plan's later payments do not repeat it).
 * Composed here from payments' order, the organization's seller and brand, products' kinds and invoicing's plan for
 * the document, so none of these modules reads another's tables. A failed send throws only its code and is retried.
 */
export function orderConfirmationModule({
  auth,
}: {
  auth: () => ConfirmationAuth;
}): ModuleDefinition {
  return defineModule({
    id: 'order-confirmation',
    version: '1.0.0',
    dependsOn: ['organization', 'payments', 'products', 'invoicing', 'consents'],
    listens: [
      on(orderPaid, 'job', async ({ orderId }, context) => {
        const order = await getOrder(context, orderId);
        if (!order?.paidAt) return;
        const seller = await getSeller(context);
        const kinds = await itemKinds(context, order);
        const document = await orderDocumentPlan(context, { order, seller });
        const consents = await orderConsents(context, order.id);
        const discount = order.items.reduce((sum, item) => sum + item.discount, 0);
        await auth().sendToStudent({
          organizationId: context.tenantId,
          userId: order.buyer.userId,
          brand: await studentBrand(context),
          build: (recipient) =>
            orderConfirmationEmail({
              locale: recipient.locale,
              to: recipient.to,
              brand: recipient.brand,
              url: `${recipient.origin}/learn`,
              number: order.number,
              currency: order.currency,
              items: order.items.map((item, index) => ({
                kind: kinds[index] ?? item.kind,
                title: item.title,
                amount: item.amount,
              })),
              total: order.total,
              coupon:
                order.couponCode && discount > 0 ? { code: order.couponCode, discount } : null,
              vatIncluded: seller?.vatStatus === 'active',
              installments:
                order.installments > 1
                  ? {
                      count: order.installments,
                      first: installmentAmounts(order.total, order.installments)[0] ?? 0,
                    }
                  : null,
              seller: seller ? { name: seller.name, taxId: seller.taxId } : null,
              waiver: consents.find((each) => each.kind === 'withdrawal')?.text ?? null,
              legal: consents.find((each) => each.kind === 'terms')?.links ?? [],
              invoice: document ? { document: document.kind, service: document.service } : null,
            }),
        });
      }),
    ],
  });
}

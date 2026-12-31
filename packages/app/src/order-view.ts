import { courseAccessOf } from '@openeduro/enrolments';
import { orderDocuments, type DocumentSummary } from '@openeduro/invoicing';
import {
  getOrder,
  orderPayments,
  type DisputeRecord,
  type OrderDetail,
  type OrderPayments,
  type RefundRecord,
} from '@openeduro/payments';
import type { TenantContext } from '@openeduro/platform';
import { productAccessOf } from '@openeduro/products';

/** A step of an order's history (mockup OrderDetail, ADR 0037), from what the modules keep. */
export type OrderHistoryEntry =
  | { kind: 'placed'; at: Date }
  | { kind: 'paid'; at: Date; method: string | null; amount: number }
  /** A later installment: `number` is 2 for the second. */
  | { kind: 'installment'; at: Date; number: number; amount: number }
  | { kind: 'refund'; at: Date; refund: RefundRecord }
  | { kind: 'dispute'; at: Date; dispute: DisputeRecord }
  | { kind: 'ended'; at: Date; status: 'failed' | 'expired' | 'canceled' }
  | { kind: 'document'; at: Date; document: DocumentSummary }
  | { kind: 'access-opened' | 'access-closed'; at: Date; title: string };

/** An order as its detail page shows it. */
export interface OrderView {
  order: OrderDetail;
  payments: OrderPayments;
  /** Its invoice or bill and their corrections, in order. */
  documents: DocumentSummary[];
  /** The earliest first. */
  history: OrderHistoryEntry[];
}

const ENDED = ['failed', 'expired', 'canceled'] as const;
const endedStatus = (status: string) => ENDED.find((ended) => ended === status) ?? null;

function paymentEntries(order: OrderDetail, payments: OrderPayments): OrderHistoryEntry[] {
  const [first, ...later] = payments.charges;
  const status = endedStatus(order.status);
  return [
    { kind: 'placed', at: order.createdAt },
    ...(order.paidAt
      ? [
          {
            kind: 'paid' as const,
            at: order.paidAt,
            method: order.method,
            amount: first?.amount ?? order.total,
          },
        ]
      : []),
    ...later.map((charge, index) => ({
      kind: 'installment' as const,
      at: charge.createdAt,
      number: index + 2,
      amount: charge.amount,
    })),
    ...payments.refunds.map((refund) => ({
      kind: 'refund' as const,
      at: refund.createdAt,
      refund,
    })),
    ...payments.disputes.map((dispute) => ({
      kind: 'dispute' as const,
      at: dispute.createdAt,
      dispute,
    })),
    ...(status && payments.endedAt
      ? [{ kind: 'ended' as const, at: payments.endedAt, status }]
      : []),
  ];
}

/** Access to the order's courses and products that opened or closed since the order was placed. */
async function accessEntries(
  context: TenantContext,
  order: OrderDetail,
  now: Date,
): Promise<OrderHistoryEntry[]> {
  const titles = new Map(order.items.map((item) => [`${item.kind}:${item.refId}`, item.title]));
  const idsOf = (kind: string) =>
    order.items.filter((item) => item.kind === kind).map((item) => item.refId);
  const userId = order.buyer.userId;
  const access = [
    ...(await courseAccessOf(context, userId, idsOf('course'))).map((row) => ({
      key: `course:${row.courseId}`,
      opened: row.enrolledAt,
      until: row.accessUntil,
    })),
    ...(await productAccessOf(context, userId, idsOf('product'))).map((row) => ({
      key: `product:${row.productId}`,
      opened: row.grantedAt,
      until: row.accessUntil,
    })),
  ];
  const since = order.createdAt.getTime();
  return access.flatMap(({ key, opened, until }): OrderHistoryEntry[] => {
    const title = titles.get(key) ?? '';
    return [
      ...(opened.getTime() >= since ? [{ kind: 'access-opened' as const, at: opened, title }] : []),
      ...(until && until <= now && until.getTime() >= since
        ? [{ kind: 'access-closed' as const, at: until, title }]
        : []),
    ];
  });
}

/**
 * An order's detail page (mockup OrderDetail, ADR 0037): the order, its payments and refunds, its documents, and a
 * history composed from payments, invoicing, enrolments and products, with no event log of its own. Null when the
 * platform has no such order.
 */
export async function orderView(
  context: TenantContext,
  orderId: string,
  now: Date = new Date(),
): Promise<OrderView | null> {
  const order = await getOrder(context, orderId);
  const payments = order ? await orderPayments(context, orderId) : null;
  if (!order || !payments) return null;
  const documents = (await orderDocuments(context, [orderId])).get(orderId) ?? [];
  const history = [
    ...paymentEntries(order, payments),
    ...documents.map((document) => ({
      kind: 'document' as const,
      at: document.issuedAt ?? document.createdAt,
      document,
    })),
    ...(await accessEntries(context, order, now)),
  ].sort((a, b) => a.at.getTime() - b.at.getTime());
  return { order, payments, documents, history };
}

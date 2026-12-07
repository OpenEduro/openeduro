import { randomUUID } from 'node:crypto';
import type { InferEntity } from '@mikro-orm/core';
import { coursePrice } from '@openeduro/courses';
import type { TenantContext } from '@openeduro/platform';
import { z } from 'zod';
import { stripeScope, type PaymentDeps } from './accounts';
import { PaymentAccount, PaymentCharge, PaymentOrder, PaymentOrderItem } from './entity';
import { PaymentError, assertId } from './errors';
import { StripeRefused, StripeUnreachable, type StripeScope } from './gateway';
import {
  ORDER_STATUSES,
  installmentAmounts,
  methodsFor,
  type Currency,
  type OrderStatus,
  type PaymentMethod,
} from './rules';

type OrderRow = InferEntity<typeof PaymentOrder>;

export interface Buyer {
  /** The buyer's account: a student of the platform (Better Auth's user id). */
  userId: string;
  email: string;
  name: string;
}

const CHECKOUT_SCHEMA = z.object({
  courseId: z.string(),
  buyer: z.object({
    userId: z.string().min(1).max(64),
    email: z.email().max(254),
    name: z.string().trim().min(1).max(120),
  }),
  installments: z.number().int().min(1).max(12),
  returnUrl: z.url(),
});
export type CheckoutInput = z.input<typeof CHECKOUT_SCHEMA>;

export interface StartedCheckout {
  orderId: string;
  /** Stripe's checkout session: the ThankYou page gets it back in its return address. */
  checkoutSessionId: string;
  number: number;
  total: number;
  currency: Currency;
  /** For Stripe's Payment Element on the checkout page. */
  clientSecret: string;
  /** The connected account the checkout runs on (`connect`), or the platform's own publishable key (`keys`). */
  stripeAccount: string | null;
  publishableKey: string | null;
}

export interface OrderDetail {
  id: string;
  number: number;
  status: OrderStatus;
  currency: Currency;
  total: number;
  refunded: number;
  installments: number;
  paidInstallments: number;
  buyer: Buyer;
  items: { kind: string; refId: string; title: string; amount: number }[];
  paidAt: Date | null;
  createdAt: Date;
}

/** Order numbers are given one at a time per platform. */
async function lockNumbers({ em, tenantId }: TenantContext): Promise<void> {
  await em.execute('select pg_advisory_xact_lock(hashtextextended(?, 0))', [
    `payments-orders:${tenantId}`,
  ]);
}

/** Stripe's refusals and silences as the module's errors. */
export async function askStripe<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (error instanceof StripeRefused) throw new PaymentError('not-ready');
    if (error instanceof StripeUnreachable) throw new PaymentError('stripe-unreachable');
    throw error;
  }
}

const isMethod = (value: string): value is PaymentMethod =>
  value === 'card' || value === 'blik' || value === 'p24';

/** The platform's Stripe scope when it can take payments now, with the methods it takes. */
async function readyScope(context: TenantContext, deps: PaymentDeps) {
  const row = await context.em.findOne(PaymentAccount, {});
  const scope = await stripeScope(context, deps);
  if (!row || !scope || row.state !== 'connected') throw new PaymentError('not-ready');
  return { scope, methods: row.methods.filter(isMethod), publishableKey: row.publishableKey };
}

/**
 * Starts paying for a course (mockup Checkout): a pending order for the buyer, and a Stripe checkout session on the
 * platform's own account with the methods it takes, at once or in the course's installments by card.
 */
export async function startCourseCheckout(
  context: TenantContext,
  deps: PaymentDeps,
  input: CheckoutInput,
): Promise<StartedCheckout> {
  const { courseId, buyer, installments, returnUrl } = CHECKOUT_SCHEMA.parse(input);
  const { scope, methods, publishableKey } = await readyScope(context, deps);
  const sale = await coursePrice(context, courseId);
  // Published, and not private (only for students added by hand).
  const price = sale?.status === 'published' && sale.visibility !== 'private' ? sale.price : null;
  if (!sale || !price) throw new PaymentError('not-for-sale');
  if (installments > 1 && price.installments !== installments) {
    throw new PaymentError('not-for-sale');
  }
  const offered = methodsFor(methods, price.currency, installments);
  if (offered.length === 0) throw new PaymentError('not-ready');

  // Stripe first, then the order's number: the platform's numbering lock is never held while Stripe answers.
  const { em, tenantId } = context;
  const orderId = randomUUID();
  const [first = 0, rest = 0] = installmentAmounts(price.amount, installments);
  const session = await askStripe(() =>
    deps.gateway.createCheckout(scope, {
      orderId,
      tenantId,
      currency: price.currency,
      email: buyer.email,
      name: sale.title,
      amount: price.amount,
      installments: installments > 1 ? { count: installments, first, rest } : null,
      methods: offered,
      returnUrl,
    }),
  );
  await lockNumbers(context);
  const last = await em.findOne(PaymentOrder, {}, { orderBy: { number: 'desc' } });
  const order = em.create(PaymentOrder, {
    id: orderId,
    tenantId,
    number: (last?.number ?? 0) + 1,
    status: 'pending',
    currency: price.currency,
    total: price.amount,
    refunded: 0,
    installments,
    paidInstallments: 0,
    buyerUserId: buyer.userId,
    buyerEmail: buyer.email,
    buyerName: buyer.name,
    checkoutSessionId: session.id,
    subscriptionId: null,
    paidAt: null,
  });
  em.create(PaymentOrderItem, {
    tenantId,
    order,
    kind: 'course',
    refId: sale.courseId,
    title: sale.title,
    amount: price.amount,
  });
  await em.flush();
  return {
    orderId: order.id,
    checkoutSessionId: session.id,
    number: order.number,
    total: order.total,
    currency: price.currency,
    clientSecret: session.clientSecret ?? '',
    stripeAccount: scope.mode === 'connect' ? scope.account : null,
    publishableKey: scope.mode === 'keys' ? (publishableKey ?? null) : null,
  };
}

export async function requireOrder({ em }: TenantContext, id: string): Promise<OrderRow> {
  assertId(id);
  const order = await em.findOne(PaymentOrder, { id });
  if (!order) throw new PaymentError('not-found');
  return order;
}

const statusOf = (value: string): OrderStatus =>
  ORDER_STATUSES.find((status) => status === value) ?? 'pending';

/** The order with its items, or null when the platform has no such order. */
export async function getOrder(context: TenantContext, id: string): Promise<OrderDetail | null> {
  const order = await requireOrder(context, id).catch((error: unknown) => {
    if (error instanceof PaymentError) return null;
    throw error;
  });
  return order ? orderDetail(context, order) : null;
}

/** Stripe's checkout session ids, as the ThankYou page gets them back. */
export const CHECKOUT_SESSION_ID = z.string().regex(/^cs_[A-Za-z0-9_]{1,250}$/);

/** The order of a Stripe checkout session (the ThankYou page), or null when the platform has none. */
export async function checkoutOrder(
  context: TenantContext,
  checkoutSessionId: string,
): Promise<OrderDetail | null> {
  if (!CHECKOUT_SESSION_ID.safeParse(checkoutSessionId).success) return null;
  const order = await context.em.findOne(PaymentOrder, { checkoutSessionId });
  return order ? orderDetail(context, order) : null;
}

async function orderDetail(context: TenantContext, order: OrderRow): Promise<OrderDetail> {
  const items = await context.em.find(
    PaymentOrderItem,
    { order: order.id },
    { orderBy: { id: 'asc' } },
  );
  return {
    id: order.id,
    number: order.number,
    status: statusOf(order.status),
    currency: order.currency === 'EUR' ? 'EUR' : 'PLN',
    total: order.total,
    refunded: order.refunded,
    installments: order.installments,
    paidInstallments: order.paidInstallments,
    buyer: { userId: order.buyerUserId, email: order.buyerEmail, name: order.buyerName },
    items: items.map(({ kind, refId, title, amount }) => ({ kind, refId, title, amount })),
    paidAt: order.paidAt ?? null,
    createdAt: order.createdAt,
  };
}

/** A course an order bought, for enrolments (ADR 0030). */
export interface PurchasedCourse {
  courseId: string;
  userId: string;
  /**
   * When the latest of the buyer's orders that still pay for the course was paid (paid, or refunded in part); null
   * when none does any more (refunded whole, or an installment plan given up): the course closes for the buyer.
   */
  paidAt: Date | null;
}

/** Orders that pay for what they bought. */
const PAYING: OrderStatus[] = ['paid', 'partially-refunded'];

/**
 * The courses of an order with what pays for them now, read again on each of the order's events: whatever order
 * the jobs run in, enrolments follow the orders as they are.
 */
export async function purchasedCourses(
  context: TenantContext,
  orderId: string,
): Promise<PurchasedCourse[]> {
  const order = await requireOrder(context, orderId);
  const { em } = context;
  const items = await em.find(PaymentOrderItem, { order: order.id, kind: 'course' });
  const userId = order.buyerUserId;
  const courses: PurchasedCourse[] = [];
  // One query after another: they share the transaction's connection.
  for (const { refId: courseId } of items) {
    const paying = await em.find(
      PaymentOrderItem,
      { kind: 'course', refId: courseId, order: { buyerUserId: userId, status: { $in: PAYING } } },
      { populate: ['order'] },
    );
    const times = paying.flatMap((item) =>
      item.order.paidAt ? [item.order.paidAt.getTime()] : [],
    );
    courses.push({
      courseId,
      userId,
      paidAt: times.length > 0 ? new Date(Math.max(...times)) : null,
    });
  }
  return courses;
}

/** Orders whose payments can be refunded: paid, refunded in part, or an installment plan given up. */
const REFUNDABLE: OrderStatus[] = ['paid', 'partially-refunded', 'canceled'];

/**
 * Refunds an order whole through Stripe (the dialog of mockup OrderDetail): every charge not refunded yet, then an
 * unfinished installment plan stops. Refunds go first, so an order whose refund failed can be refunded again. The
 * order changes when Stripe confirms (`charge.refunded`, `customer.subscription.deleted`).
 */
export async function refundOrder(
  context: TenantContext,
  deps: PaymentDeps,
  orderId: string,
): Promise<void> {
  const order = await requireOrder(context, orderId);
  const charges = (await context.em.find(PaymentCharge, { order: order.id })).filter(
    (item) => item.refunded < item.amount,
  );
  if (!REFUNDABLE.includes(statusOf(order.status)) || charges.length === 0) {
    throw new PaymentError('not-refundable');
  }
  const scope: StripeScope | null = await stripeScope(context, deps);
  if (!scope) throw new PaymentError('not-ready');
  for (const charge of charges) {
    await askStripe(() => deps.gateway.refund(scope, charge.paymentIntentId));
  }
  const subscriptionId = order.subscriptionId;
  if (subscriptionId && order.paidInstallments < order.installments) {
    const subscription = await askStripe(() =>
      deps.gateway.retrieveSubscription(scope, subscriptionId),
    );
    if (subscription.status !== 'canceled') {
      await askStripe(() => deps.gateway.cancelSubscription(scope, subscriptionId));
    }
  }
}

/**
 * Limits a paid order's installment plan to its count (the job of `orderPaid`): Stripe ends it after the last
 * installment. Run after the payment is kept, so Stripe's answer never undoes it; again when it fails.
 */
export async function limitOrderInstallments(
  context: TenantContext,
  deps: PaymentDeps,
  orderId: string,
): Promise<void> {
  const order = await requireOrder(context, orderId);
  const subscriptionId = order.subscriptionId;
  if (!subscriptionId || order.installments <= 1 || order.status !== 'paid') return;
  const scope = await stripeScope(context, deps);
  if (!scope) return;
  await askStripe(() => deps.gateway.limitInstallments(scope, subscriptionId, order.installments));
}

/**
 * Stops the platform's installment plans when its deletion is scheduled (ADR 0015, 0017): the students are charged
 * no more.
 */
export async function cancelPlatformSubscriptions(
  context: TenantContext,
  deps: PaymentDeps,
): Promise<void> {
  const scope = await stripeScope(context, deps);
  if (!scope) return;
  const orders = await context.em.find(PaymentOrder, {
    subscriptionId: { $ne: null },
    status: { $in: ['paid', 'partially-refunded'] },
  });
  for (const order of orders) {
    const subscriptionId = order.subscriptionId;
    if (!subscriptionId || order.paidInstallments >= order.installments) continue;
    // A plan Stripe refuses to cancel (e.g. cancelled already) does not keep the others charging.
    await askStripe(() => deps.gateway.cancelSubscription(scope, subscriptionId)).catch(
      (error: unknown) => {
        if (!(error instanceof PaymentError && error.code === 'not-ready')) throw error;
      },
    );
  }
}

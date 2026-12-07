import { randomUUID } from 'node:crypto';
import type { InferEntity } from '@mikro-orm/core';
import type { TenantContext } from '@openeduro/platform';
import { z } from 'zod';
import { stripeScope, type PaymentDeps } from './accounts';
import { PaymentAccount, PaymentCharge, PaymentOrder, PaymentOrderItem } from './entity';
import { PaymentError, assertId } from './errors';
import { StripeRefused, StripeUnreachable, type StripeScope } from './gateway';
import {
  AMOUNT_MAX,
  CURRENCIES,
  INSTALLMENTS_MAX,
  INSTALLMENTS_MIN,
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

/**
 * Something sold, as the app's catalog gives it (ADR 0032): payments know no course or product, only what the order
 * holds. The catalog reads the price from its module at the moment the checkout starts.
 */
const SALE_ITEM = z.object({
  kind: z.string().regex(/^[a-z]{1,16}$/),
  refId: z.uuid(),
  title: z.string().trim().min(1).max(200),
  amount: z.number().int().min(0).max(AMOUNT_MAX),
  currency: z.enum(CURRENCIES),
  /** The most installments the item may be paid in; null when only at once. */
  installments: z.number().int().min(INSTALLMENTS_MIN).max(INSTALLMENTS_MAX).nullable(),
});
export type SaleItem = z.infer<typeof SALE_ITEM>;

/** At most this many items in one cart. */
const CART_ITEMS_MAX = 20;

const CHECKOUT_SCHEMA = z.object({
  items: z.array(SALE_ITEM).max(CART_ITEMS_MAX),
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

/** What a cart pays: its currency, total and the installments it allows (every item has them: the fewest). */
function cartOf(items: SaleItem[], installments: number) {
  const [first] = items;
  const keys = new Set(items.map(({ kind, refId }) => `${kind}:${refId}`));
  const total = items.reduce((sum, item) => sum + item.amount, 0);
  if (!first || keys.size !== items.length || total <= 0 || total > AMOUNT_MAX) return null;
  if (items.some((item) => item.currency !== first.currency)) return null;
  // Free items ride along at 0: only the items paid for decide the installments.
  const counts = items.filter((item) => item.amount > 0).map((item) => item.installments);
  const allowed = counts.every((count) => count !== null) ? Math.min(...counts) : null;
  if (installments > 1 && installments !== allowed) return null;
  return { currency: first.currency, total };
}

/** What Stripe shows as the payment's name: the items' titles. */
const NAME_MAX = 250;
const cartName = (items: SaleItem[]) => {
  const name = items.map((item) => item.title).join(', ');
  return name.length > NAME_MAX ? `${name.slice(0, NAME_MAX - 1)}…` : name;
};

/**
 * Starts paying for a cart (mockup Checkout, ADR 0032): a pending order for the buyer with the cart's items, and a
 * Stripe checkout session on the platform's own account with the methods it takes, at once or in installments by card
 * when every item allows them. Free items ride along at 0; a cart with nothing to pay goes without Stripe.
 */
export async function startCheckout(
  context: TenantContext,
  deps: PaymentDeps,
  input: CheckoutInput,
): Promise<StartedCheckout> {
  const { items, buyer, installments, returnUrl } = CHECKOUT_SCHEMA.parse(input);
  const cart = cartOf(items, installments);
  if (!cart) throw new PaymentError('not-for-sale');
  const { scope, methods, publishableKey } = await readyScope(context, deps);
  const offered = methodsFor(methods, cart.currency, installments);
  if (offered.length === 0) throw new PaymentError('not-ready');

  // Stripe first, then the order's number: the platform's numbering lock is never held while Stripe answers.
  const { em, tenantId } = context;
  const orderId = randomUUID();
  const [first = 0, rest = 0] = installmentAmounts(cart.total, installments);
  const session = await askStripe(() =>
    deps.gateway.createCheckout(scope, {
      orderId,
      tenantId,
      currency: cart.currency,
      email: buyer.email,
      name: cartName(items),
      amount: cart.total,
      items: items.map(({ title, amount }) => ({ name: title, amount })),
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
    currency: cart.currency,
    total: cart.total,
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
  for (const [position, item] of items.entries()) {
    em.create(PaymentOrderItem, {
      tenantId,
      order,
      position,
      kind: item.kind,
      refId: item.refId,
      title: item.title,
      amount: item.amount,
    });
  }
  await em.flush();
  return {
    orderId: order.id,
    checkoutSessionId: session.id,
    number: order.number,
    total: order.total,
    currency: cart.currency,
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
    { orderBy: { position: 'asc' } },
  );
  return {
    ...detailOf(order),
    items: items.map(({ kind, refId, title, amount }) => ({ kind, refId, title, amount })),
  };
}

/** An order's detail without its items. */
function detailOf(order: OrderRow): Omit<OrderDetail, 'items'> {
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
    paidAt: order.paidAt ?? null,
    createdAt: order.createdAt,
  };
}

/** An item an order bought, for the purchase access (ADR 0030, 0032). */
export interface PurchasedItem {
  kind: string;
  refId: string;
  userId: string;
  /**
   * When the latest of the buyer's orders that still pay for the item was paid (paid, or refunded in part); null when
   * none does any more (refunded whole, or an installment plan given up): the item closes for the buyer.
   */
  paidAt: Date | null;
}

/** Orders that pay for what they bought. */
const PAYING: OrderStatus[] = ['paid', 'partially-refunded'];

/**
 * The items of an order with what pays for them now, read again on each of the order's events: whatever order the
 * jobs run in, access follows the orders as they are.
 */
export async function purchasedItems(
  context: TenantContext,
  orderId: string,
): Promise<PurchasedItem[]> {
  const order = await requireOrder(context, orderId);
  const { em } = context;
  const items = await em.find(
    PaymentOrderItem,
    { order: order.id },
    { orderBy: { position: 'asc' } },
  );
  const userId = order.buyerUserId;
  const purchased: PurchasedItem[] = [];
  // One query after another: they share the transaction's connection.
  for (const { kind, refId } of items) {
    const paying = await em.find(
      PaymentOrderItem,
      { kind, refId, order: { buyerUserId: userId, status: { $in: PAYING } } },
      { populate: ['order'] },
    );
    const times = paying.flatMap((item) =>
      item.order.paidAt ? [item.order.paidAt.getTime()] : [],
    );
    purchased.push({
      kind,
      refId,
      userId,
      paidAt: times.length > 0 ? new Date(Math.max(...times)) : null,
    });
  }
  return purchased;
}

/**
 * When the buyer last paid for any of these items with an order that still pays (paid, or refunded in part), or
 * null: e.g. a course bought on its own or in a bundle (ADR 0032).
 */
export async function paidAtFor(
  { em }: TenantContext,
  userId: string,
  refs: readonly { kind: string; refId: string }[],
): Promise<Date | null> {
  if (refs.length === 0) return null;
  const paying = await em.find(
    PaymentOrderItem,
    {
      $or: refs.map(({ kind, refId }) => ({ kind, refId })),
      order: { buyerUserId: userId, status: { $in: PAYING } },
    },
    { populate: ['order'] },
  );
  const times = paying.flatMap((item) => (item.order.paidAt ? [item.order.paidAt.getTime()] : []));
  return times.length > 0 ? new Date(Math.max(...times)) : null;
}

/** How many paid orders hold each item (the panel's "Sprzedaż"), in the order asked. */
export async function salesCounts(
  { em }: TenantContext,
  refs: readonly { kind: string; refId: string }[],
): Promise<number[]> {
  const ids = [...new Set(refs.map(({ refId }) => refId))];
  if (ids.length === 0) return [];
  const sold = await em.find(
    PaymentOrderItem,
    { refId: { $in: ids }, order: { status: { $in: PAYING } } },
    { fields: ['kind', 'refId', 'order'] },
  );
  const orders = new Map<string, Set<string>>();
  for (const item of sold) {
    const key = `${item.kind}:${item.refId}`;
    orders.set(key, (orders.get(key) ?? new Set()).add(item.order.id));
  }
  return refs.map(({ kind, refId }) => orders.get(`${kind}:${refId}`)?.size ?? 0);
}

/** Orders with their items, read in two queries whatever their number. */
async function withItems({ em }: TenantContext, orders: OrderRow[]): Promise<OrderDetail[]> {
  if (orders.length === 0) return [];
  const items = await em.find(
    PaymentOrderItem,
    { order: { $in: orders.map((order) => order.id) } },
    { orderBy: { position: 'asc' } },
  );
  const byOrder = new Map<string, OrderDetail['items']>();
  for (const { order, kind, refId, title, amount } of items) {
    byOrder.set(order.id, [...(byOrder.get(order.id) ?? []), { kind, refId, title, amount }]);
  }
  return orders.map((order) => ({ ...detailOf(order), items: byOrder.get(order.id) ?? [] }));
}

/**
 * The orders paid in a period (`from` included, `to` not), by when they were paid, with their items: whatever happened
 * to them since (refunded in part or whole, a plan given up). At most `limit`, the earliest paid first, when given.
 * For invoicing's sales record and CSV (ADR 0033).
 */
export async function paidOrders(
  context: TenantContext,
  { from, to, limit }: { from: Date; to: Date; limit?: number },
): Promise<OrderDetail[]> {
  const orders = await context.em.find(
    PaymentOrder,
    { paidAt: { $gte: from, $lt: to } },
    { orderBy: { paidAt: 'asc', number: 'asc' }, ...(limit === undefined ? {} : { limit }) },
  );
  return withItems(context, orders);
}

const ORDER_ID = z.uuid();

/**
 * Many orders at once by their ids, with their items, by id (e.g. invoicing's documents list, ADR 0033); ids that are
 * not the platform's orders are left out.
 */
export async function ordersByIds(
  context: TenantContext,
  ids: readonly string[],
): Promise<Map<string, OrderDetail>> {
  const valid = [...new Set(ids.filter((id) => ORDER_ID.safeParse(id).success))];
  if (valid.length === 0) return new Map();
  const orders = await context.em.find(PaymentOrder, { id: { $in: valid } });
  return new Map((await withItems(context, orders)).map((order) => [order.id, order]));
}

/** An order in the platform's data export (ADR 0015): the order, its items and Stripe's payments for it. */
export interface ExportedOrder extends OrderDetail {
  charges: { paymentIntentId: string; amount: number; refunded: number }[];
}

/** Every order of the platform, by number, for the data export. */
export async function exportOrders(context: TenantContext): Promise<ExportedOrder[]> {
  const { em } = context;
  const orders = await em.find(PaymentOrder, {}, { orderBy: { number: 'asc' } });
  const exported: ExportedOrder[] = [];
  // One read after another: they share the transaction's connection.
  for (const order of orders) {
    const charges = await em.find(PaymentCharge, { order: order.id }, { orderBy: { id: 'asc' } });
    exported.push({
      ...(await orderDetail(context, order)),
      charges: charges.map(({ paymentIntentId, amount, refunded }) => ({
        paymentIntentId,
        amount,
        refunded,
      })),
    });
  }
  return exported;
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

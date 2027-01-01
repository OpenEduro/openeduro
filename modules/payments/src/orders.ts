import { randomBytes, randomUUID } from 'node:crypto';
import { LockMode, type InferEntity } from '@mikro-orm/core';
import type { EventBus, TenantContext } from '@openeduro/platform';
import { z } from 'zod';
import { stripeScope, type PaymentDeps } from './accounts';
import { PaymentAccount, PaymentCharge, PaymentOrder, PaymentOrderItem } from './entity';
import { PaymentError, assertId } from './errors';
import { orderPaid } from './events';
import { StripeRefused, StripeUnreachable } from './gateway';
import {
  AMOUNT_MAX,
  CURRENCIES,
  INSTALLMENTS_MAX,
  INSTALLMENTS_MIN,
  ORDER_STATUSES,
  accessSuspendedAt,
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
const SALE_ITEM = z
  .object({
    kind: z.string().regex(/^[a-z]{1,16}$/),
    refId: z.uuid(),
    title: z.string().trim().min(1).max(200),
    /** The item's price. */
    amount: z.number().int().min(0).max(AMOUNT_MAX),
    currency: z.enum(CURRENCIES),
    /** The most installments the item may be paid in; null when only at once. */
    installments: z.number().int().min(INSTALLMENTS_MIN).max(INSTALLMENTS_MAX).nullable(),
    /**
     * What a coupon takes off the price (ADR 0034), as `@openeduro/app` composes it: the item is charged
     * `amount - discount`, never below 0.
     */
    discount: z.number().int().min(0).max(AMOUNT_MAX).default(0),
  })
  .refine((item) => item.discount <= item.amount, { path: ['discount'] });
export type SaleItem = z.input<typeof SALE_ITEM>;
type PricedItem = z.output<typeof SALE_ITEM>;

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
  /** The coupon whose discounts the items carry (ADR 0034), kept with the order. */
  couponCode: z.string().trim().min(1).max(20).nullish(),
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
  /**
   * Paid already: a cart discounted to nothing (ADR 0034 D3) is paid without Stripe, so there is no payment form
   * (`clientSecret` is empty); the ThankYou page shows the order by its `checkoutSessionId` like any other.
   */
  paid: boolean;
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
  /**
   * What the order holds, in the cart's order: `amount` is what the item costs in the order (they add up to `total`;
   * invoices and records use it), `discount` what a coupon took off its price (ADR 0034).
   */
  items: OrderItem[];
  /** The coupon the buyer used (ADR 0034), or null. */
  couponCode: string | null;
  /** How it was paid, as Stripe names the method (`card`, `blik`, `p24`, …); null when unknown (ADR 0037). */
  method: string | null;
  /** A refund in part closed the buyer's access (ADR 0037). */
  accessClosed: boolean;
  /** Since when a payment is lost to a dispute, which closed the access (ADR 0048); null when none is. */
  disputeLostAt: Date | null;
  /** Since when an installment is unpaid (ADR 0039); null when none is. */
  overdueSince: Date | null;
  /** Who cancelled the installment plan in the panel; null when nobody did. */
  canceledBy: string | null;
  paidAt: Date | null;
  createdAt: Date;
}

export interface OrderItem {
  kind: string;
  refId: string;
  title: string;
  amount: number;
  discount: number;
}

const itemOf = ({
  kind,
  refId,
  title,
  amount,
  discount,
}: InferEntity<typeof PaymentOrderItem>): OrderItem => ({ kind, refId, title, amount, discount });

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

const charged = (item: PricedItem) => item.amount - item.discount;

/**
 * What a cart pays: its currency, total and the installments it allows (every item has them: the fewest). A cart a
 * coupon discounted to nothing (ADR 0034 D3) is `free`: paid at once without Stripe. A cart free from the start is
 * never an order (free products are claimed, ADR 0032).
 */
function cartOf(items: PricedItem[], installments: number) {
  const [first] = items;
  const keys = new Set(items.map(({ kind, refId }) => `${kind}:${refId}`));
  const total = items.reduce((sum, item) => sum + charged(item), 0);
  const discounted = items.some((item) => item.discount > 0);
  if (!first || keys.size !== items.length || total > AMOUNT_MAX) return null;
  if (total <= 0 && !discounted) return null;
  if (items.some((item) => item.currency !== first.currency)) return null;
  if (total === 0) return { currency: first.currency, total, free: true };
  // Free items ride along at 0: only the items paid for decide the installments.
  const counts = items.filter((item) => charged(item) > 0).map((item) => item.installments);
  const allowed = counts.every((count) => count !== null) ? Math.min(...counts) : null;
  if (installments > 1 && installments !== allowed) return null;
  return { currency: first.currency, total, free: false };
}

/** What Stripe shows as the payment's name: the items' titles. */
const NAME_MAX = 250;
const cartName = (items: PricedItem[]) => {
  const name = items.map((item) => item.title).join(', ');
  return name.length > NAME_MAX ? `${name.slice(0, NAME_MAX - 1)}…` : name;
};

/**
 * Starts paying for a cart (mockup Checkout, ADR 0032): a pending order for the buyer with the cart's items, and a
 * Stripe checkout session on the platform's own account with the methods it takes, at once or in installments by card
 * when every item allows them. Free items ride along at 0. Each item is charged its price less its coupon discount
 * (ADR 0034): Stripe gets the lowered lines, never a Stripe coupon. A cart discounted to nothing is paid at once
 * without Stripe and announced on `events` like any paid order (D3), so access and invoicing follow it.
 */
export async function startCheckout(
  context: TenantContext,
  deps: PaymentDeps,
  input: CheckoutInput,
  events?: EventBus,
): Promise<StartedCheckout> {
  const { items, buyer, installments, returnUrl, couponCode } = CHECKOUT_SCHEMA.parse(input);
  const cart = cartOf(items, installments);
  if (!cart) throw new PaymentError('not-for-sale');
  if (cart.free) {
    if (!events) throw new Error('An order discounted to nothing needs the event bus');
    return startPaidOrder(context, events, { items, buyer, couponCode: couponCode ?? null });
  }
  const { scope, methods, publishableKey } = await readyScope(context, deps);
  const offered = methodsFor(methods, cart.currency, installments);
  if (offered.length === 0) throw new PaymentError('not-ready');

  // Stripe first, then the order's number: the platform's numbering lock is never held while Stripe answers.
  const orderId = randomUUID();
  const [first = 0, rest = 0] = installmentAmounts(cart.total, installments);
  const session = await askStripe(() =>
    deps.gateway.createCheckout(scope, {
      orderId,
      tenantId: context.tenantId,
      currency: cart.currency,
      email: buyer.email,
      name: cartName(items),
      amount: cart.total,
      items: items.map((item) => ({ name: item.title, amount: charged(item) })),
      installments: installments > 1 ? { count: installments, first, rest } : null,
      methods: offered,
      returnUrl,
    }),
  );
  const order = await createOrder(context, {
    id: orderId,
    items,
    buyer,
    currency: cart.currency,
    installments,
    checkoutSessionId: session.id,
    couponCode: couponCode ?? null,
    paidAt: null,
  });
  return {
    orderId: order.id,
    checkoutSessionId: session.id,
    number: order.number,
    total: order.total,
    currency: cart.currency,
    clientSecret: session.clientSecret ?? '',
    stripeAccount: scope.mode === 'connect' ? scope.account : null,
    publishableKey: scope.mode === 'keys' ? (publishableKey ?? null) : null,
    paid: false,
  };
}

/**
 * Gives up an unpaid order whose buyer starts another (ADR 0048): the order is expired here, and the returned `close`
 * makes Stripe expire its session, so nobody can pay it any more. Call `close` last in the same transaction: Stripe does
 * not roll back with it. When `close` gives false, the session was paid meanwhile: roll everything back. Null when the
 * order cannot be given up: paid, its payment on its way, or a session Stripe does not know (other keys since then).
 */
export async function abandonCheckout(
  context: TenantContext,
  deps: PaymentDeps,
  orderId: string,
): Promise<{ close: () => Promise<boolean> } | null> {
  const { em } = context;
  const gone = { close: () => Promise.resolve(true) };
  const isGone = ({ status }: OrderRow) => status === 'expired' || status === 'failed';
  const found = await requireOrder(context, orderId);
  if (isGone(found)) return gone;
  const sessionId = found.checkoutSessionId;
  if (found.status !== 'pending' || !sessionId) return null;
  const scope = await stripeScope(context, deps);
  if (!scope) return null;
  const statusNow = () =>
    unlessRefused(async () => (await deps.gateway.retrieveCheckout(scope, sessionId)).status);
  const status = await statusNow();
  if (status !== 'open' && status !== 'expired') return null;
  const order = await em.findOneOrFail(
    PaymentOrder,
    { id: found.id },
    { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true },
  );
  if (order.status !== 'pending') return isGone(order) ? gone : null;
  order.status = 'expired';
  order.endedAt = new Date();
  await em.flush();
  if (status === 'expired') return gone;
  return {
    close: async () => {
      const closed = await unlessRefused(async () => {
        await deps.gateway.expireCheckout(scope, sessionId);
        return true;
      });
      // Refused: paid, or expired, meanwhile.
      return closed ?? (await statusNow()) === 'expired';
    },
  };
}

/** Stripe's answer, or null when it refuses the call. */
async function unlessRefused<T>(call: () => Promise<T>): Promise<T | null> {
  try {
    return await call();
  } catch (error) {
    if (error instanceof StripeRefused) return null;
    if (error instanceof StripeUnreachable) throw new PaymentError('stripe-unreachable');
    throw error;
  }
}

/** A new order of the platform with its items, numbered next. */
async function createOrder(
  context: TenantContext,
  fields: {
    id: string;
    items: PricedItem[];
    buyer: Buyer;
    currency: Currency;
    installments: number;
    checkoutSessionId: string;
    couponCode: string | null;
    paidAt: Date | null;
  },
): Promise<OrderRow> {
  const { em, tenantId } = context;
  const { items, buyer, paidAt } = fields;
  await lockNumbers(context);
  const last = await em.findOne(PaymentOrder, {}, { orderBy: { number: 'desc' } });
  const order = em.create(PaymentOrder, {
    id: fields.id,
    tenantId,
    number: (last?.number ?? 0) + 1,
    status: paidAt ? 'paid' : 'pending',
    currency: fields.currency,
    total: items.reduce((sum, item) => sum + charged(item), 0),
    refunded: 0,
    installments: fields.installments,
    paidInstallments: paidAt ? 1 : 0,
    buyerUserId: buyer.userId,
    buyerEmail: buyer.email,
    buyerName: buyer.name,
    checkoutSessionId: fields.checkoutSessionId,
    subscriptionId: null,
    couponCode: fields.couponCode,
    paidAt,
  });
  for (const [position, item] of items.entries()) {
    em.create(PaymentOrderItem, {
      tenantId,
      order,
      position,
      kind: item.kind,
      refId: item.refId,
      title: item.title,
      amount: charged(item),
      discount: item.discount,
    });
  }
  await em.flush();
  return order;
}

/**
 * A cart discounted to nothing (ADR 0034 D3): paid now, at once, without Stripe. Its session id is random and
 * unguessable like Stripe's, so the ThankYou page reads it the same way (`checkoutOrder`).
 */
async function startPaidOrder(
  context: TenantContext,
  events: EventBus,
  { items, buyer, couponCode }: { items: PricedItem[]; buyer: Buyer; couponCode: string | null },
): Promise<StartedCheckout> {
  const [first] = items;
  const currency: Currency = first?.currency ?? 'PLN';
  const checkoutSessionId = `cs_free_${randomBytes(24).toString('hex')}`;
  const order = await createOrder(context, {
    id: randomUUID(),
    items,
    buyer,
    currency,
    installments: 1,
    checkoutSessionId,
    couponCode,
    paidAt: new Date(),
  });
  await events.emit(context, orderPaid, { orderId: order.id });
  return {
    orderId: order.id,
    checkoutSessionId,
    number: order.number,
    total: 0,
    currency,
    clientSecret: '',
    stripeAccount: null,
    publishableKey: null,
    paid: true,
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
  return { ...detailOf(order), items: items.map(itemOf) };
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
    couponCode: order.couponCode ?? null,
    method: order.method ?? null,
    accessClosed: order.accessClosed,
    disputeLostAt: order.disputeLostAt ?? null,
    overdueSince: order.overdueSince ?? null,
    canceledBy: order.canceledBy ?? null,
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
export const PAYING: OrderStatus[] = ['paid', 'partially-refunded'];
/**
 * Whether an order gives access to what it bought: no refund in part, cancelled plan or lost dispute closed it (ADR 0037, 0039, 0048), and
 * it pays, with no installment unpaid for longer than the grace period, or it is a plan the creator cancelled but left
 * the access of.
 */
function givesAccess(order: OrderRow, now: Date): boolean {
  if (order.accessClosed || order.disputeLostAt) return false;
  if (order.status === 'canceled') return order.canceledBy != null;
  if (!PAYING.some((status) => status === order.status)) return false;
  return !order.overdueSince || accessSuspendedAt(order.overdueSince) > now;
}
/**
 * What an order does for what it bought, for what is counted per order (a package of meetings, ADR 0058): `open`,
 * `paused` while an installment is unpaid for too long, or `closed` by a refund, a lost dispute or an ended plan. Null
 * when the platform has no such order.
 */
export async function orderAccess(
  { em }: TenantContext,
  orderId: string,
  now: Date = new Date(),
): Promise<'open' | 'paused' | 'closed' | null> {
  const order = await em.findOne(PaymentOrder, { id: orderId }, { refresh: true });
  if (!order) return null;
  if (givesAccess(order, now)) return 'open';
  const stopped =
    order.accessClosed || order.disputeLostAt || !PAYING.some((status) => status === order.status);
  return stopped ? 'closed' : 'paused';
}

/** Orders that may give access; `givesAccess` decides. */
const MAY_GIVE_ACCESS = {
  status: { $in: [...PAYING, 'canceled'] },
  accessClosed: false,
  disputeLostAt: null,
};

/**
 * The items of an order with what pays for them now, read again on each of the order's events: whatever order the
 * jobs run in, access follows the orders as they are.
 */
export async function purchasedItems(
  context: TenantContext,
  orderId: string,
  now: Date = new Date(),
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
      { kind, refId, order: { buyerUserId: userId, ...MAY_GIVE_ACCESS } },
      { populate: ['order'] },
    );
    const times = paying.flatMap((item) =>
      item.order.paidAt && givesAccess(item.order, now) ? [item.order.paidAt.getTime()] : [],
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
  now: Date = new Date(),
): Promise<Date | null> {
  if (refs.length === 0) return null;
  const paying = await em.find(
    PaymentOrderItem,
    {
      $or: refs.map(({ kind, refId }) => ({ kind, refId })),
      order: { buyerUserId: userId, ...MAY_GIVE_ACCESS },
    },
    { populate: ['order'] },
  );
  const times = paying.flatMap(({ order }) =>
    order.paidAt && givesAccess(order, now) ? [order.paidAt.getTime()] : [],
  );
  return times.length > 0 ? new Date(Math.max(...times)) : null;
}

/** A paying order's payment for one item (mockup ProductBuyers): who, which order, how much and when. */
export interface ItemPayment {
  userId: string;
  orderId: string;
  /** What the item cost in the order, after its discount. */
  amount: number;
  currency: string;
  paidAt: Date | null;
  /** False once a refund in part closed the access the order opened (ADR 0037), or while it is suspended (ADR 0039). */
  givesAccess: boolean;
}

/**
 * The payments of the orders that still pay for the item (paid, or refunded in part) or whose cancelled plan left its
 * access, newest first.
 */
export async function itemPayments(
  { em }: TenantContext,
  { kind, refId }: { kind: string; refId: string },
  now: Date = new Date(),
): Promise<ItemPayment[]> {
  if (!z.uuid().safeParse(refId).success) return [];
  const items = await em.find(
    PaymentOrderItem,
    {
      kind,
      refId,
      order: {
        $or: [
          { status: { $in: PAYING } },
          { status: 'canceled', canceledBy: { $ne: null }, accessClosed: false },
        ],
      },
    },
    { populate: ['order'], orderBy: { order: { paidAt: 'desc' }, id: 'asc' } },
  );
  return items.map((item) => ({
    userId: item.order.buyerUserId,
    orderId: item.order.id,
    amount: item.amount,
    currency: item.order.currency,
    paidAt: item.order.paidAt ?? null,
    givesAccess: givesAccess(item.order, now),
  }));
}

/**
 * Whether any order of the platform, in any state, holds the item: a course or product that was ever in a checkout
 * can only be archived, never deleted (ADR 0035).
 */
export async function hasOrdersFor(
  { em }: TenantContext,
  { kind, refId }: { kind: string; refId: string },
): Promise<boolean> {
  if (!z.uuid().safeParse(refId).success) return false;
  return (await em.count(PaymentOrderItem, { kind, refId })) > 0;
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
export async function withItems({ em }: TenantContext, orders: OrderRow[]): Promise<OrderDetail[]> {
  if (orders.length === 0) return [];
  const items = await em.find(
    PaymentOrderItem,
    { order: { $in: orders.map((order) => order.id) } },
    { orderBy: { position: 'asc' } },
  );
  const byOrder = new Map<string, OrderDetail['items']>();
  for (const item of items) {
    byOrder.set(item.order.id, [...(byOrder.get(item.order.id) ?? []), itemOf(item)]);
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

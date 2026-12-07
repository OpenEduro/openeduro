import { LockMode, UniqueConstraintViolationException, type InferEntity } from '@mikro-orm/core';
import type { MikroORM } from '@mikro-orm/postgresql';
import { withTenant } from '@openeduro/db';
import type { EventBus, TenantContext } from '@openeduro/platform';
import { z } from 'zod';
import { refreshPaymentAccount, stripeScope, type PaymentDeps } from './accounts';
import { PaymentAccount, PaymentCharge, PaymentEvent, PaymentOrder } from './entity';
import { orderCanceled, orderPaid, orderRefunded, stripeEventReceived } from './events';
import { StripeRefused, type StripeScope } from './gateway';
import { CHECKOUT_SESSION_ID, askStripe } from './orders';

type OrderRow = InferEntity<typeof PaymentOrder>;

const UUID = z.uuid();

/**
 * The platform a connected account belongs to, for the installation's Connect webhook (ADR 0030): the platform named
 * in the account's metadata (set by the installation when it created the account), and only if that platform has
 * the account. Null for any other account.
 */
export async function tenantOfStripeAccount(
  orm: MikroORM,
  deps: PaymentDeps,
  account: string,
): Promise<string | null> {
  const view = await deps.gateway
    .retrieveAccount({ mode: 'connect', account })
    .catch((error: unknown) => {
      if (error instanceof StripeRefused) return null;
      throw error;
    });
  const tenantId = view?.tenantId;
  if (!tenantId || !UUID.safeParse(tenantId).success) return null;
  const owns = await withTenant(orm, tenantId, (em) =>
    em.count(PaymentAccount, { mode: 'connect', stripeAccountId: account }),
  );
  return owns > 0 ? tenantId : null;
}

/**
 * A Stripe event arrived for the platform (its webhook checked the signature): kept once, then handled in the
 * background (`stripeEventReceived`). Null when the event was already received, as Stripe delivers again.
 */
export async function receiveStripeEvent(
  context: TenantContext,
  events: EventBus,
  { stripeEventId, type }: { stripeEventId: string; type: string },
): Promise<string | null> {
  const { em, tenantId } = context;
  if ((await em.count(PaymentEvent, { stripeEventId })) > 0) return null;
  const row = em.create(PaymentEvent, {
    tenantId,
    stripeEventId: stripeEventId.slice(0, 255),
    type: type.slice(0, 100),
    processedAt: null,
  });
  try {
    await em.flush();
  } catch (error) {
    // Received meanwhile by another delivery.
    if (error instanceof UniqueConstraintViolationException) return null;
    throw error;
  }
  await events.emit(context, stripeEventReceived, { eventId: row.id });
  return row.id;
}

async function recordCharge(
  { em, tenantId }: TenantContext,
  order: OrderRow,
  paymentIntentId: string,
  amount: number,
): Promise<boolean> {
  if ((await em.count(PaymentCharge, { paymentIntentId })) > 0) return false;
  em.create(PaymentCharge, { tenantId, order, paymentIntentId, amount, refunded: 0 });
  return true;
}

/** The checkout was paid (at once, or its first installment): the order is paid, once. */
async function checkoutPaid(
  context: TenantContext,
  deps: PaymentDeps,
  events: EventBus,
  scope: StripeScope,
  checkoutId: string,
): Promise<void> {
  const view = await askStripe(() => deps.gateway.retrieveCheckout(scope, checkoutId));
  if (!view.paid || !view.orderId || !UUID.safeParse(view.orderId).success) return;
  // Locked: the buyer's return (confirmCheckout) and Stripe's event may confirm the same checkout at once.
  const order = await context.em.findOne(
    PaymentOrder,
    { id: view.orderId, checkoutSessionId: checkoutId },
    { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true },
  );
  if (order?.status !== 'pending') return;
  order.status = 'paid';
  order.paidAt = new Date();
  order.paidInstallments = 1;
  order.subscriptionId = view.subscriptionId;
  if (view.paymentIntentId) {
    await recordCharge(context, order, view.paymentIntentId, view.amountPaid);
  }
  await context.em.flush();
  const subscriptionId = view.subscriptionId;
  if (subscriptionId && order.installments > 1) {
    await askStripe(() =>
      deps.gateway.limitInstallments(scope, subscriptionId, order.installments),
    );
  }
  await events.emit(context, orderPaid, { orderId: order.id });
}

/**
 * The buyer came back from paying (the ThankYou page): the order is paid now if Stripe says so, without waiting for
 * Stripe's event. Read from Stripe like the event, so the buyer's return proves nothing by itself; a session that is
 * no order's of the platform does nothing.
 */
export async function confirmCheckout(
  context: TenantContext,
  deps: PaymentDeps,
  events: EventBus,
  checkoutSessionId: string,
): Promise<void> {
  if (!CHECKOUT_SESSION_ID.safeParse(checkoutSessionId).success) return;
  const order = await context.em.findOne(PaymentOrder, { checkoutSessionId });
  if (order?.status !== 'pending') return;
  const scope = await stripeScope(context, deps);
  if (!scope) return;
  await checkoutPaid(context, deps, events, scope, checkoutSessionId);
}

/** Stripe charged an installment. */
async function invoicePaid(
  context: TenantContext,
  deps: PaymentDeps,
  scope: StripeScope,
  invoiceId: string,
): Promise<void> {
  const invoice = await askStripe(() => deps.gateway.retrieveInvoice(scope, invoiceId));
  if (!invoice.paid || !invoice.subscriptionId || !invoice.paymentIntentId) return;
  const order = await context.em.findOne(PaymentOrder, {
    subscriptionId: invoice.subscriptionId,
  });
  if (!order || order.status === 'pending') return;
  if (!(await recordCharge(context, order, invoice.paymentIntentId, invoice.amountPaid))) return;
  order.paidInstallments = Math.min(order.installments, order.paidInstallments + 1);
  await context.em.flush();
}

/** A charge was refunded (here or in Stripe's dashboard): the order follows; a whole refund closes its courses. */
async function chargeRefunded(
  context: TenantContext,
  deps: PaymentDeps,
  events: EventBus,
  scope: StripeScope,
  chargeId: string,
): Promise<void> {
  const charge = await askStripe(() => deps.gateway.retrieveCharge(scope, chargeId));
  if (!charge.paymentIntentId) return;
  const { em } = context;
  const row = await em.findOne(PaymentCharge, { paymentIntentId: charge.paymentIntentId });
  if (!row) return;
  row.refunded = Math.min(row.amount, charge.amountRefunded);
  const order = await em.findOneOrFail(PaymentOrder, { id: row.order.id });
  const charges = await em.find(PaymentCharge, { order: order.id });
  order.refunded = charges.reduce((sum, item) => sum + item.refunded, 0);
  const wasRefunded = order.status === 'refunded';
  if (order.refunded >= order.total) order.status = 'refunded';
  else if (order.refunded > 0 && order.status === 'paid') order.status = 'partially-refunded';
  await em.flush();
  if (order.status === 'refunded' && !wasRefunded) {
    await events.emit(context, orderRefunded, { orderId: order.id });
  }
}

/** An installment plan ended: complete, or given up unpaid (its courses close). */
async function subscriptionEnded(
  context: TenantContext,
  deps: PaymentDeps,
  events: EventBus,
  scope: StripeScope,
  subscriptionId: string,
): Promise<void> {
  const subscription = await askStripe(() =>
    deps.gateway.retrieveSubscription(scope, subscriptionId),
  );
  if (subscription.status !== 'canceled') return;
  const order = await context.em.findOne(PaymentOrder, { subscriptionId });
  if (!order || order.paidInstallments >= order.installments) return;
  if (order.status !== 'paid' && order.status !== 'partially-refunded') return;
  order.status = 'canceled';
  await context.em.flush();
  await events.emit(context, orderCanceled, { orderId: order.id });
}

/**
 * Handles a received Stripe event in the background (the job of `stripeEventReceived`): the event and its object are
 * read from Stripe again, never trusted from the delivery, and handled once.
 */
export async function handleStripeEvent(
  context: TenantContext,
  deps: PaymentDeps,
  events: EventBus,
  eventId: string,
): Promise<void> {
  const row = await context.em.findOne(PaymentEvent, { id: eventId });
  if (!row || row.processedAt) return;
  const scope = await stripeScope(context, deps);
  if (scope) {
    const event = await askStripe(() => deps.gateway.retrieveEvent(scope, row.stripeEventId));
    const id = event.objectId;
    switch (event.type) {
      case 'account.updated':
        await refreshPaymentAccount(context, deps);
        break;
      case 'checkout.session.completed':
      case 'checkout.session.async_payment_succeeded':
        await checkoutPaid(context, deps, events, scope, id);
        break;
      case 'invoice.paid':
        await invoicePaid(context, deps, scope, id);
        break;
      case 'charge.refunded':
        await chargeRefunded(context, deps, events, scope, id);
        break;
      case 'customer.subscription.deleted':
        await subscriptionEnded(context, deps, events, scope, id);
        break;
      default:
        break;
    }
  }
  row.processedAt = new Date();
  await context.em.flush();
}

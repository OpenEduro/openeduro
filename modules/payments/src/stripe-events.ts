import { LockMode, UniqueConstraintViolationException, type InferEntity } from '@mikro-orm/core';
import type { MikroORM } from '@mikro-orm/postgresql';
import { withTenant } from '@openeduro/db';
import type { EventBus, TenantContext } from '@openeduro/platform';
import { z } from 'zod';
import { refreshPaymentAccount, stripeScope, type PaymentDeps } from './accounts';
import { PaymentAccount, PaymentCharge, PaymentEvent, PaymentOrder } from './entity';
import {
  accessChanged,
  orderCanceled,
  orderPaid,
  orderRefunded,
  stripeEventReceived,
} from './events';
import { StripeRefused, type StripeScope } from './gateway';
import { CHECKOUT_SESSION_ID, askStripe } from './orders';
import { clearOverdue, installmentFailed, installmentVoided, overduePaid } from './installments';
import { reconcileRefunds, stopDisputedPlan, stopRefundedPlan, voidOpenInvoices } from './refunds';
import type { OrderStatus } from './rules';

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

/** An event not handled this long after it arrived lost its job (its retries ran out): a new delivery queues another. */
const STUCK_AFTER_MS = 60_000;

/**
 * A Stripe event arrived for the platform (its webhook checked the signature): kept once, then handled in the
 * background (`stripeEventReceived`). Null when the event was already received, as Stripe delivers again; but an
 * event still not handled a minute after it arrived is handed to a new job, so Stripe's retries can finish it.
 */
export async function receiveStripeEvent(
  context: TenantContext,
  events: EventBus,
  { stripeEventId, type }: { stripeEventId: string; type: string },
): Promise<string | null> {
  const { em, tenantId } = context;
  const known = await em.findOne(PaymentEvent, { stripeEventId });
  if (known) {
    if (known.processedAt || known.createdAt.getTime() > Date.now() - STUCK_AFTER_MS) return null;
    await events.emit(context, stripeEventReceived, { eventId: known.id });
    return known.id;
  }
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

/** Longer than a payment's own event can wait for its job's retries. */
const EARLY_DISPUTE_MS = 7 * 24 * 60 * 60_000;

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

/**
 * A dispute's job that ran before its payment was recorded found nothing to change (ADR 0048): the payment's disputes
 * are read once it is. Stripe is asked only when a dispute's event came lately.
 */
async function earlyDispute(
  context: TenantContext,
  deps: PaymentDeps,
  events: EventBus,
  scope: StripeScope,
  paymentIntentId: string | null,
): Promise<void> {
  const came = await context.em.count(PaymentEvent, {
    type: { $like: 'charge.dispute.%' },
    createdAt: { $gt: new Date(Date.now() - EARLY_DISPUTE_MS) },
  });
  if (came > 0) await disputesChanged(context, deps, events, scope, paymentIntentId);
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
  order.method = view.paymentMethod?.slice(0, 32) ?? null;
  if (view.paymentIntentId) {
    await recordCharge(context, order, view.paymentIntentId, view.amountPaid);
  }
  await context.em.flush();
  // The order's own job limits an installment plan (`limitOrderInstallments`), after this commits.
  await events.emit(context, orderPaid, { orderId: order.id });
  await earlyDispute(context, deps, events, scope, view.paymentIntentId);
}

/**
 * A checkout ended unpaid (ADR 0037): abandoned (`expired`, Stripe expired its session) or its delayed payment failed
 * (`failed`). Only a pending order moves, as Stripe says of the session now; nothing is announced, as nothing was paid
 * or opened.
 */
async function checkoutEnded(
  context: TenantContext,
  deps: PaymentDeps,
  scope: StripeScope,
  checkoutId: string,
  status: 'expired' | 'failed',
): Promise<void> {
  const view = await askStripe(() => deps.gateway.retrieveCheckout(scope, checkoutId));
  if (view.paid) return;
  if (status === 'expired' ? view.status !== 'expired' : view.status !== 'complete') return;
  const order = await context.em.findOne(
    PaymentOrder,
    { checkoutSessionId: checkoutId },
    { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true },
  );
  if (order?.status !== 'pending') return;
  order.status = status;
  order.endedAt = new Date();
  await context.em.flush();
}

const lockedOrder = (context: TenantContext, where: { subscriptionId: string }) =>
  context.em.findOne(PaymentOrder, where, {
    lockMode: LockMode.PESSIMISTIC_WRITE,
    refresh: true,
  });

/** Stops a plan whose installments are all paid, in case Stripe could not limit it (`limitOrderInstallments`). */
async function endPaidPlan(
  deps: PaymentDeps,
  scope: StripeScope,
  subscriptionId: string,
): Promise<void> {
  const subscription = await askStripe(() =>
    deps.gateway.retrieveSubscription(scope, subscriptionId),
  );
  if (subscription.status === 'canceled') return;
  await askStripe(() => deps.gateway.cancelSubscription(scope, subscriptionId));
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

/** Stripe charged an installment, or the student paid an overdue one. */
async function invoicePaid(
  context: TenantContext,
  deps: PaymentDeps,
  events: EventBus,
  scope: StripeScope,
  invoiceId: string,
): Promise<void> {
  const invoice = await askStripe(() => deps.gateway.retrieveInvoice(scope, invoiceId));
  const { subscriptionId, paymentIntentId } = invoice;
  if (!invoice.paid || !subscriptionId) return;
  // Locked: two invoices' jobs may count at once.
  const order = await lockedOrder(context, { subscriptionId });
  if (!order || order.status === 'pending') return;
  // The first installment is counted with the checkout; its invoice only brings its payment when the checkout had none.
  const first = (await context.em.count(PaymentCharge, { order: order.id })) === 0;
  // Settled outside Stripe (the creator marked it paid): counted under the invoice's id, with no money to refund.
  if (!paymentIntentId && first) return;
  const recorded = paymentIntentId
    ? await recordCharge(context, order, paymentIntentId, invoice.amountPaid)
    : await recordCharge(context, order, invoice.id, 0);
  if (!recorded) return;
  if (!first) order.paidInstallments = Math.min(order.installments, order.paidInstallments + 1);
  const complete = order.paidInstallments >= order.installments;
  // Stripe had given the plan up, but its last installment was paid after all (ADR 0039): the order pays again.
  const revived = complete && order.status === 'canceled' && !order.canceledBy;
  if (revived) {
    order.status = order.refunded > 0 ? 'partially-refunded' : 'paid';
    order.endedAt = null;
  }
  await context.em.flush();
  if (revived) await events.emit(context, accessChanged, { orderId: order.id });
  await overduePaid(context, deps, events, scope, order);
  if (complete) await endPaidPlan(deps, scope, subscriptionId);
  await earlyDispute(context, deps, events, scope, paymentIntentId);
}

/** Whether every payment of the order is refunded and nothing more will be paid: the order is refunded whole. */
async function refundedWhole({ em }: TenantContext, order: OrderRow): Promise<boolean> {
  const charges = await em.find(PaymentCharge, { order: order.id });
  const paid = charges.reduce((sum, item) => sum + item.amount, 0);
  const refunded = charges.reduce((sum, item) => sum + item.refunded, 0);
  const planEnded =
    order.status === 'canceled' ||
    order.status === 'refunded' ||
    order.paidInstallments >= order.installments;
  return paid > 0 && refunded >= paid && planEnded;
}

/** The order's status once its refunds changed, up or down: a refund may fail after it succeeded (ADR 0045). */
async function statusAfterRefunds(context: TenantContext, order: OrderRow): Promise<OrderStatus> {
  if (await refundedWhole(context, order)) return 'refunded';
  if (order.status === 'canceled') return 'canceled';
  // Refunded whole until now, and its plan was stopped with that refund.
  if (order.status === 'refunded' && order.paidInstallments < order.installments) return 'canceled';
  return order.refunded > 0 ? 'partially-refunded' : 'paid';
}

/**
 * A payment's refunds changed (here or in Stripe's dashboard): the order follows what Stripe gave back; a whole refund
 * closes its courses, and one that failed after all opens them again (ADR 0045). Every refund that adds to the order's
 * refunded amount is announced, in part too: invoicing corrects the invoice by it (ADR 0033), and the purchase access
 * reads the order again.
 */
async function refundsChanged(
  context: TenantContext,
  deps: PaymentDeps,
  events: EventBus,
  scope: StripeScope,
  paymentIntentId: string | null,
): Promise<void> {
  if (!paymentIntentId) return;
  const { em } = context;
  const found = await em.findOne(PaymentCharge, { paymentIntentId });
  if (!found) return;
  // The order first: a refund asked in the panel is kept before Stripe hears of it (`refundOrder`).
  const order = await em.findOneOrFail(
    PaymentOrder,
    { id: found.order.id },
    { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true },
  );
  const row = await em.findOneOrFail(PaymentCharge, { id: found.id }, { refresh: true });
  // Read once the order is locked, so a late job never brings back an older answer.
  const refunds = await askStripe(() => deps.gateway.listRefunds(scope, paymentIntentId));
  const confirmed = await reconcileRefunds(context, order, paymentIntentId, refunds);
  const given = refunds.filter(({ status }) => status === 'succeeded');
  row.refunded = Math.min(
    row.amount,
    given.reduce((sum, { amount }) => sum + amount, 0),
  );
  const charges = await em.find(PaymentCharge, { order: order.id });
  const before = { refunded: order.refunded, status: order.status };
  order.refunded = charges.reduce((sum, item) => sum + item.refunded, 0);
  order.status = await statusAfterRefunds(context, order);
  await em.flush();
  // Everything paid is refunded (in the panel or Stripe's dashboard): the plan stops here too, in case stopping it
  // after the panel's refund failed (ADR 0037); the order ends refunded with `customer.subscription.deleted`.
  const paid = charges.reduce((sum, item) => sum + item.amount, 0);
  if (paid > 0 && order.refunded >= paid) await stopRefundedPlan(context, deps, order, scope);
  const payload = { orderId: order.id };
  const grew =
    order.refunded > before.refunded ||
    (order.status === 'refunded' && before.status !== 'refunded');
  // Once for each refund it confirmed, also one whose last part failed: a job tells the buyer of one.
  const announced = Math.max(grew ? 1 : 0, confirmed);
  for (let told = 0; told < announced; told += 1) {
    await events.emit(context, orderRefunded, payload);
  }
  // A refund failed: the access it closed may be open again.
  if (announced === 0 && refunds.some(({ status }) => status === 'failed')) {
    await events.emit(context, accessChanged, payload);
  }
}

/**
 * The buyer disputed a payment at their bank, or the bank decided (ADR 0048): the payment keeps Stripe's disputes, and
 * the order gives no access while one of its payments is lost. A lost payment also stops an unfinished plan. An open
 * dispute closes nothing: the bank may take months to decide.
 */
async function disputesChanged(
  context: TenantContext,
  deps: PaymentDeps,
  events: EventBus,
  scope: StripeScope,
  paymentIntentId: string | null,
): Promise<void> {
  if (!paymentIntentId) return;
  const { em } = context;
  const found = await em.findOne(PaymentCharge, { paymentIntentId });
  if (!found) return;
  const order = await em.findOneOrFail(
    PaymentOrder,
    { id: found.order.id },
    { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true },
  );
  const row = await em.findOneOrFail(PaymentCharge, { id: found.id }, { refresh: true });
  // Read once the order is locked, so a late job never brings back an older answer.
  const disputes = await askStripe(() => deps.gateway.listDisputes(scope, paymentIntentId));
  row.disputes = disputes.map(({ id, amount, state, createdAt }) => ({
    id,
    amount,
    state,
    createdAt: createdAt.toISOString(),
  }));
  row.disputeLost = Math.min(
    row.amount,
    disputes
      .filter(({ state }) => state === 'lost')
      .reduce((total, { amount }) => total + amount, 0),
  );
  await em.flush();
  const lost = (await em.count(PaymentCharge, { order: order.id, disputeLost: { $gt: 0 } })) > 0;
  const changed = lost !== Boolean(order.disputeLostAt);
  if (changed) order.disputeLostAt = lost ? new Date() : null;
  await em.flush();
  if (lost) await stopDisputedPlan(context, deps, order, scope);
  if (changed) await events.emit(context, accessChanged, { orderId: order.id });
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
  const order = await lockedOrder(context, { subscriptionId });
  if (!order || order.paidInstallments >= order.installments) return;
  if (order.status !== 'paid' && order.status !== 'partially-refunded') return;
  order.status = 'canceled';
  order.endedAt = new Date();
  clearOverdue(order);
  // Stopped by a whole refund (`refundOrder`), whose refunds Stripe confirmed first: the order is refunded.
  if (await refundedWhole(context, order)) order.status = 'refunded';
  await context.em.flush();
  // The last installment may still be paid through Stripe's link; with more to come, paying one would open nothing.
  if (order.installments - order.paidInstallments > 1) {
    await voidOpenInvoices(deps, scope, subscriptionId);
  }
  await events.emit(context, order.status === 'refunded' ? orderRefunded : orderCanceled, {
    orderId: order.id,
  });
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
      case 'checkout.session.expired':
        await checkoutEnded(context, deps, scope, id, 'expired');
        break;
      case 'checkout.session.async_payment_failed':
        await checkoutEnded(context, deps, scope, id, 'failed');
        break;
      case 'invoice.paid':
        await invoicePaid(context, deps, events, scope, id);
        break;
      case 'invoice.voided':
        await installmentVoided(context, deps, events, scope, id);
        break;
      case 'invoice.payment_failed':
        await installmentFailed(context, deps, events, scope, id);
        break;
      case 'charge.refunded':
        await refundsChanged(
          context,
          deps,
          events,
          scope,
          (await askStripe(() => deps.gateway.retrieveCharge(scope, id))).paymentIntentId,
        );
        break;
      // A refund on its way got through, or failed, also long after it succeeded (ADR 0045).
      case 'refund.updated':
      case 'refund.failed':
        await refundsChanged(
          context,
          deps,
          events,
          scope,
          (await askStripe(() => deps.gateway.retrieveRefund(scope, id))).paymentIntentId,
        );
        break;
      case 'charge.dispute.created':
      case 'charge.dispute.updated':
      case 'charge.dispute.closed':
        await disputesChanged(
          context,
          deps,
          events,
          scope,
          (await askStripe(() => deps.gateway.retrieveDispute(scope, id))).paymentIntentId,
        );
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

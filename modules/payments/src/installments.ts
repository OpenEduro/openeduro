import { LockMode, raw, type InferEntity } from '@mikro-orm/core';
import type { EventBus, TenantContext } from '@openeduro/platform';
import { z } from 'zod';
import { stripeScope, type PaymentDeps } from './accounts';
import { PaymentOrder, PaymentRefund } from './entity';
import { PaymentError, assertId } from './errors';
import { accessChanged, installmentOverdue, orderCanceled } from './events';
import type { StripeScope } from './gateway';
import { searchFilter, type Revenue } from './order-list';
import { PAYING, askStripe, getOrder, withItems, type OrderDetail } from './orders';
import { stopPlan } from './refunds';
import {
  ORDERS_PAGE_SIZE,
  PLAN_TAB_NAMES,
  accessSuspendedAt,
  installmentAmounts,
  installmentDue,
  overdueReminderAt,
  type PlanState,
  type PlanTab,
} from './rules';

// Installment plans in the panel and overdue installments (ADR 0039).

type OrderRow = InferEntity<typeof PaymentOrder>;

/** Delayed jobs run a little after their moment, so that a clock slightly behind still finds it passed. */
const MARGIN_MS = 10_000;
const after = (date: Date) => new Date(date.getTime() + MARGIN_MS);

const UNFINISHED = {
  [raw((alias) => `${alias}.paid_installments < ${alias}.installments`)]: [],
};
const RUNNING = { status: { $in: PAYING }, ...UNFINISHED };

const isRunning = (order: OrderRow) =>
  PAYING.some((status) => status === order.status) && order.paidInstallments < order.installments;

export function clearOverdue(order: OrderRow): void {
  order.overdueSince = null;
  order.overdueNotifiedAt = null;
  order.overdueRemindedAt = null;
}

/** Marks the order overdue from `since`, and queues what follows: the emails, and the end of its access. */
async function becomeOverdue(
  context: TenantContext,
  events: EventBus,
  order: OrderRow,
  since: Date,
): Promise<void> {
  clearOverdue(order);
  order.overdueSince = since;
  await context.em.flush();
  const payload = { orderId: order.id };
  await events.emit(context, installmentOverdue, payload);
  const reminder = overdueReminderAt(since);
  if (reminder > new Date()) {
    await events.emit(context, installmentOverdue, payload, { startAfter: after(reminder) });
  }
  await events.emit(context, accessChanged, payload, {
    startAfter: after(accessSuspendedAt(since)),
  });
}

/** Stripe could not charge an installment (`invoice.payment_failed`): the order is overdue from the first failure. */
export async function installmentFailed(
  context: TenantContext,
  deps: PaymentDeps,
  events: EventBus,
  scope: StripeScope,
  invoiceId: string,
): Promise<void> {
  const invoice = await askStripe(() => deps.gateway.retrieveInvoice(scope, invoiceId));
  const { subscriptionId } = invoice;
  // Paid or voided meanwhile, or a checkout's first payment, which the checkout itself handles.
  if (!invoice.open || !subscriptionId) return;
  const order = await context.em.findOne(
    PaymentOrder,
    { subscriptionId },
    { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true },
  );
  if (!order || !isRunning(order) || order.overdueSince) return;
  // Asked again under the lock: it may have been paid, and counted, while this job waited for the order.
  if (!(await askStripe(() => deps.gateway.retrieveInvoice(scope, invoiceId))).open) return;
  // A new card used to pay it serves the next installments too; a refusal does not hide that the order is overdue.
  await askStripe(() => deps.gateway.keepPayingCard(scope, subscriptionId)).catch(
    (error: unknown) => {
      if (!(error instanceof PaymentError && error.code === 'not-ready')) throw error;
    },
  );
  await becomeOverdue(context, events, order, new Date());
}

/**
 * An installment of an overdue order was paid or voided (the order locked and counted): access opens again, unless another
 * installment is unpaid too; then the order is overdue from the day that one was due.
 */
export async function overduePaid(
  context: TenantContext,
  deps: PaymentDeps,
  events: EventBus,
  scope: StripeScope,
  order: OrderRow,
): Promise<void> {
  const { subscriptionId, paidAt } = order;
  if (!order.overdueSince || !subscriptionId || !paidAt) return;
  const unpaid = isRunning(order)
    ? await askStripe(() => deps.gateway.openInvoices(scope, subscriptionId))
    : [];
  if (unpaid.length > 0) {
    const due = installmentDue(paidAt, order.paidInstallments);
    const now = new Date();
    await becomeOverdue(context, events, order, due < now ? due : now);
  } else {
    clearOverdue(order);
    await context.em.flush();
  }
  await events.emit(context, accessChanged, { orderId: order.id });
}

/** Nobody has to pay an installment any more (`invoice.voided`, e.g. in Stripe's dashboard): overdue only if another is. */
export async function installmentVoided(
  context: TenantContext,
  deps: PaymentDeps,
  events: EventBus,
  scope: StripeScope,
  invoiceId: string,
): Promise<void> {
  const { subscriptionId } = await askStripe(() => deps.gateway.retrieveInvoice(scope, invoiceId));
  const order = subscriptionId
    ? await context.em.findOne(
        PaymentOrder,
        { subscriptionId },
        { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true },
      )
    : null;
  if (order) await overduePaid(context, deps, events, scope, order);
}

/** What to tell the student of an overdue installment. */
export interface OverdueNotice {
  /** `overdue` at the first failure, `reminder` shortly before access is suspended. */
  kind: 'overdue' | 'reminder';
  order: OrderDetail;
  /** What is left to pay of the installment, in minor units. */
  amount: number;
  /** Stripe's page to pay it, with any card. */
  payUrl: string;
  suspendedAt: Date;
  /** Access is suspended already, e.g. when an older installment was paid but this one is long due too. */
  suspended: boolean;
}

/**
 * The email due now about an overdue order, marked as sent in the caller's transaction (a failed send rolls it back);
 * null when none is: paid meanwhile, told already, or not the time yet. The job of `installmentOverdue`.
 */
export async function overdueNotice(
  context: TenantContext,
  deps: PaymentDeps,
  orderId: string,
  now: Date = new Date(),
): Promise<OverdueNotice | null> {
  assertId(orderId);
  const row = await context.em.findOne(
    PaymentOrder,
    { id: orderId },
    { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true },
  );
  const { subscriptionId, overdueSince } = row ?? {};
  if (!row || !subscriptionId || !overdueSince || !isRunning(row)) return null;
  const suspendedAt = accessSuspendedAt(overdueSince);
  const kind = row.overdueNotifiedAt ? 'reminder' : 'overdue';
  if (kind === 'reminder') {
    const due = overdueReminderAt(overdueSince) <= now && now < suspendedAt;
    if (row.overdueRemindedAt || !due) return null;
  }
  const scope = await stripeScope(context, deps);
  if (!scope) return null;
  const [invoice] = await askStripe(() => deps.gateway.openInvoices(scope, subscriptionId));
  const order = await getOrder(context, orderId);
  if (!invoice?.hostedUrl || !order) return null;
  if (kind === 'overdue') row.overdueNotifiedAt = now;
  else row.overdueRemindedAt = now;
  await context.em.flush();
  return {
    kind,
    order,
    amount: invoice.amountDue,
    payUrl: invoice.hostedUrl,
    suspendedAt,
    suspended: suspendedAt <= now,
  };
}

/**
 * Stripe's page where the buyer pays the unpaid installment of their own order (mockup StudentPurchases, ADR 0041), asked
 * at the click: such a page is never stored. Null for another buyer's order, and when nothing is unpaid any more;
 * throws when Stripe cannot be asked or has no page for the invoice.
 */
export async function overduePayUrl(
  context: TenantContext,
  deps: PaymentDeps,
  { orderId, buyerUserId }: { orderId: string; buyerUserId: string },
): Promise<string | null> {
  assertId(orderId);
  const order = await context.em.findOne(PaymentOrder, { id: orderId, buyerUserId });
  const subscriptionId = order?.subscriptionId;
  if (!order?.overdueSince || !subscriptionId || !isRunning(order)) return null;
  const scope = await stripeScope(context, deps);
  if (!scope) throw new PaymentError('not-ready');
  const [invoice] = await askStripe(() => deps.gateway.openInvoices(scope, subscriptionId));
  if (!invoice) return null;
  if (!invoice.hostedUrl) throw new PaymentError('not-ready');
  return invoice.hostedUrl;
}

/** Whether the buyer still has installments to pay: their account is not deleted meanwhile (ADR 0041). */
export async function hasRunningPlan({ em }: TenantContext, buyerUserId: string): Promise<boolean> {
  return (
    (await em.count(PaymentOrder, { ...RUNNING, buyerUserId, subscriptionId: { $ne: null } })) > 0
  );
}

const CANCEL_SCHEMA = z.object({
  closeAccess: z.boolean(),
  /** Who cancels (Better Auth's user id). */
  canceledBy: z.string().min(1).max(64),
});

/**
 * The creator cancels a running plan ("Anuluj raty"): Stripe charges nothing more, unpaid installments included. What
 * was paid stays paid (a refund is made in the order); access closes unless the creator leaves it.
 */
export async function cancelPlan(
  context: TenantContext,
  deps: PaymentDeps,
  events: EventBus,
  orderId: string,
  input: z.input<typeof CANCEL_SCHEMA>,
): Promise<void> {
  const { closeAccess, canceledBy } = CANCEL_SCHEMA.parse(input);
  assertId(orderId);
  const order = await context.em.findOne(
    PaymentOrder,
    { id: orderId },
    { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true },
  );
  if (!order) throw new PaymentError('not-found');
  if (!order.subscriptionId || !isRunning(order)) throw new PaymentError('not-cancelable');
  const scope = await stripeScope(context, deps);
  if (!scope) throw new PaymentError('not-ready');
  await stopPlan(context, deps, order, scope);
  order.status = 'canceled';
  order.endedAt = new Date();
  order.canceledBy = canceledBy;
  if (closeAccess) {
    order.accessClosed = true;
    // Closed by the creator's cancelling now, so a refund that fails later does not open it again.
    await context.em.nativeUpdate(PaymentRefund, { order: order.id }, { closedAccess: false });
  }
  clearOverdue(order);
  await context.em.flush();
  await events.emit(context, orderCanceled, { orderId: order.id });
}

const LIST_SCHEMA = z.object({
  tab: z.enum(PLAN_TAB_NAMES).default('all'),
  /** As in the orders list: an order number, or part of the buyer's name or email, or of an item's title. */
  query: z.string().max(200).default(''),
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(100).default(ORDERS_PAGE_SIZE),
});
export type PlanListQuery = z.input<typeof LIST_SCHEMA>;

export interface InstallmentPlan {
  order: OrderDetail;
  state: PlanState;
  /** Each installment after the first, which may be a little larger. */
  monthly: number;
  /** When the next installment is due (the unpaid one of an overdue plan); null when none is to come. */
  nextAt: Date | null;
  cancelable: boolean;
}

const PLANS = { installments: { $gt: 1 }, paidAt: { $ne: null } };
const TAB_FILTERS = {
  all: {},
  active: { ...RUNNING, overdueSince: null },
  overdue: { ...RUNNING, overdueSince: { $ne: null } },
  canceled: { status: 'canceled' },
} satisfies Record<PlanTab, object>;

function stateOf(order: OrderDetail, now: Date): PlanState {
  if (order.status === 'canceled' || order.status === 'refunded') return order.status;
  if (order.paidInstallments >= order.installments) return 'completed';
  if (!order.overdueSince) return 'active';
  return accessSuspendedAt(order.overdueSince) <= now ? 'suspended' : 'overdue';
}

const RUNNING_STATES: readonly PlanState[] = ['active', 'overdue', 'suspended'];

/** The panel's list of installment plans: one tab's plans the search finds, the newest first, a page at a time. */
export async function listPlans(
  context: TenantContext,
  query: PlanListQuery = {},
  now: Date = new Date(),
): Promise<{ plans: InstallmentPlan[]; total: number }> {
  const { tab, query: text, page, pageSize } = LIST_SCHEMA.parse(query);
  const search = await searchFilter(context, text);
  if (!search) return { plans: [], total: 0 };
  const [rows, total] = await context.em.findAndCount(
    PaymentOrder,
    { ...PLANS, ...TAB_FILTERS[tab], ...search },
    {
      orderBy: { createdAt: 'desc', number: 'desc' },
      limit: pageSize,
      offset: (page - 1) * pageSize,
    },
  );
  const plans = (await withItems(context, rows)).map((order): InstallmentPlan => {
    const state = stateOf(order, now);
    const running = RUNNING_STATES.includes(state);
    return {
      order,
      state,
      monthly: installmentAmounts(order.total, order.installments).at(-1) ?? order.total,
      nextAt: running && order.paidAt ? installmentDue(order.paidAt, order.paidInstallments) : null,
      cancelable: running,
    };
  });
  return { plans, total };
}

export interface PlanSummary {
  /** All the platform's plans, whatever became of them. */
  total: number;
  /** Plans with installments still to come, overdue ones included. */
  running: number;
  overdue: number;
  /** What the running plans bring a month, per currency. */
  monthly: Revenue[];
}

export async function planSummary({ em }: TenantContext): Promise<PlanSummary> {
  const rows = await em
    .createQueryBuilder(PaymentOrder, 'o')
    .select([
      'o.currency',
      raw('count(*)::int as running'),
      raw('count(o.overdue_since)::int as overdue'),
      raw('sum(o.total / o.installments)::bigint as amount'),
    ])
    .where({ ...PLANS, ...RUNNING })
    .groupBy('o.currency')
    .orderBy({ 'o.currency': 'asc' })
    .execute<{ currency: string; running: number; overdue: number; amount: string | number }[]>();
  const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
  return {
    total: await em.count(PaymentOrder, PLANS),
    running: sum(rows.map((row) => row.running)),
    overdue: sum(rows.map((row) => row.overdue)),
    monthly: rows.map((row) => ({
      currency: row.currency === 'EUR' ? 'EUR' : 'PLN',
      amount: Number(row.amount),
    })),
  };
}

/** The buyers with an overdue order, for the students' tab "Zaległości". */
export async function overdueBuyerIds({ em }: TenantContext): Promise<string[]> {
  const rows = await em.find(
    PaymentOrder,
    { ...RUNNING, overdueSince: { $ne: null } },
    { fields: ['buyerUserId'] },
  );
  return [...new Set(rows.map((row) => row.buyerUserId))];
}

import { LockMode, type InferEntity } from '@mikro-orm/core';
import type { TenantContext } from '@openeduro/platform';
import { z } from 'zod';
import { stripeScope, type PaymentDeps } from './accounts';
import { PaymentCharge, PaymentOrder, PaymentRefund, type RefundPart } from './entity';
import { PaymentError, assertId } from './errors';
import type { DisputeView, RefundRequest, RefundView, StripeScope } from './gateway';
import { askStripe, requireOrder } from './orders';
import {
  AMOUNT_MAX,
  REFUND_NOTE_MAX,
  REFUND_NOTE_MIN,
  REFUND_REASONS,
  type OrderStatus,
  type RefundReason,
  type RefundSource,
} from './rules';

type OrderRow = InferEntity<typeof PaymentOrder>;
type ChargeRow = InferEntity<typeof PaymentCharge>;
type RefundRow = InferEntity<typeof PaymentRefund>;

/**
 * A refund asked in the panel (the dialog of mockup OrderDetail, ADR 0037): an amount in minor units (what is left
 * when none is given), a reason, a description ("Inny" needs one) and whether a refund in part closes access.
 */
export const REFUND_SCHEMA = z
  .object({
    amount: z.number().int().min(1).max(AMOUNT_MAX).optional(),
    reason: z.enum(REFUND_REASONS).default('requested_by_customer'),
    note: z
      .string()
      .trim()
      .max(REFUND_NOTE_MAX)
      .nullish()
      .transform((note) => note || null),
    closeAccess: z.boolean().default(false),
    /** Who asks (Better Auth's user id). */
    requestedBy: z.string().min(1).max(64).nullish(),
  })
  .refine(({ reason, note }) => reason !== 'other' || (note?.length ?? 0) >= REFUND_NOTE_MIN, {
    path: ['note'],
  });
export type RefundInput = z.input<typeof REFUND_SCHEMA>;

/** A refund of an order, for its history and the refund email. */
export interface RefundRecord {
  id: string;
  amount: number;
  /** Null for a refund made in Stripe's dashboard. */
  reason: RefundReason | null;
  note: string | null;
  /** Whether it closed the buyer's access (a refund of everything always does). */
  closeAccess: boolean;
  source: RefundSource;
  requestedBy: string | null;
  createdAt: Date;
  /** How much of `amount` reached the buyer. */
  confirmed: number;
  /** How much of `amount` Stripe could not give back: it can be refunded again (ADR 0045). */
  failed: number;
  /** When Stripe reported all of it that did not fail; null while it waits, or when all of it failed. */
  confirmedAt: Date | null;
  failedAt: Date | null;
  notifiedAt: Date | null;
}

/** A payment the buyer disputed at their bank, for the order's page (ADR 0048). */
export type DisputeRecord = Pick<DisputeView, 'id' | 'amount' | 'state' | 'createdAt'>;

/** An order's payments and refunds (mockup OrderDetail), and what is left to refund. */
export interface OrderPayments {
  /** Stripe's payments, the earliest first: the payment, or each installment. */
  charges: { paymentIntentId: string; amount: number; refunded: number; createdAt: Date }[];
  refunds: RefundRecord[];
  /** The payments' disputes at the buyer's bank (ADR 0048), the earliest first. */
  disputes: DisputeRecord[];
  /** What a refund may still take: 0 when the order cannot be refunded. */
  refundable: number;
  /** When it expired, failed or its installment plan was given up. */
  endedAt: Date | null;
}

/** Orders whose payments can be refunded: paid, refunded in part, or an installment plan given up. */
const REFUNDABLE: readonly string[] = [
  'paid',
  'partially-refunded',
  'canceled',
] satisfies OrderStatus[];

const reasonOf = (value: string | null): RefundReason | null =>
  REFUND_REASONS.find((reason) => reason === value) ?? null;

const recordOf = (row: RefundRow): RefundRecord => ({
  id: row.id,
  amount: row.amount,
  reason: reasonOf(row.reason ?? null),
  note: row.note ?? null,
  closeAccess: row.closeAccess,
  source: row.source === 'stripe' ? 'stripe' : 'panel',
  requestedBy: row.requestedBy ?? null,
  createdAt: row.createdAt,
  confirmed: row.confirmed,
  failed: row.failed,
  confirmedAt: row.confirmedAt ?? null,
  failedAt: row.failedAt ?? null,
  notifiedAt: row.notifiedAt ?? null,
});

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);

/** How much of a refund has no Stripe refund yet: only of one kept before Stripe's ids were (ADR 0045). */
const unassigned = (row: RefundRow) =>
  row.amount -
  sum(row.parts.map((part) => part.amount)) -
  (row.parts.length > 0 ? 0 : row.confirmed);

/** What can still be given back of a payment: not refunded, and not taken by a dispute, open or lost (ADR 0048). */
const refundableOf = ({ amount, refunded, disputes }: ChargeRow) =>
  Math.max(
    0,
    amount -
      refunded -
      sum(
        disputes.filter(({ state }) => state === 'open' || state === 'lost').map((d) => d.amount),
      ),
  );

/** The order's payments, the newest first, and what its refunds not confirmed yet hold of them. */
async function refundState({ em }: TenantContext, order: OrderRow) {
  const charges = await em.find(
    PaymentCharge,
    { order: order.id },
    { orderBy: { createdAt: 'desc', id: 'asc' } },
  );
  const refunds = await em.find(PaymentRefund, { order: order.id });
  const held = sum(refunds.map((row) => row.amount - row.confirmed - row.failed));
  const left = sum(charges.map(refundableOf)) - held;
  return {
    charges,
    parts: refunds.flatMap((row) => row.parts),
    // Refunds kept before they had Stripe's ids hold money of a payment nobody knows.
    unassigned: sum(refunds.filter((row) => !row.confirmedAt).map((row) => unassigned(row))),
    left: REFUNDABLE.includes(order.status) ? Math.max(0, left) : 0,
  };
}

/**
 * The parts of each payment a refund takes, the newest payment first, past what refunds on their way hold of it.
 *
 * Each part's idempotency key comes from the order's state, not from the refund's row: a refund over several payments
 * that fails halfway rolls its row back, though Stripe already refunded the first parts. Tried again in the same state
 * (Stripe's events not in yet), it sends the same keys and Stripe answers with what it refunded, refunding nothing
 * twice. Any refund that went through changes the state (what is held or refunded), so the next one gets new keys. A
 * refund that failed gives its money back to the state, so the failures are counted too: with the old key Stripe would
 * only repeat the refund that failed.
 */
function partsOf(
  charges: readonly ChargeRow[],
  earlier: readonly RefundPart[],
  heldAnywhere: number,
  amount: number,
) {
  const parts: { paymentIntentId: string; amount: number; idempotencyKey: string }[] = [];
  let skip = heldAnywhere;
  let rest = amount;
  for (const charge of charges) {
    const own = earlier.filter((part) => part.paymentIntentId === charge.paymentIntentId);
    const held = sum(own.filter((part) => part.status === 'pending').map((part) => part.amount));
    const failures = own.filter((part) => part.status === 'failed').length;
    const free = Math.max(0, refundableOf(charge) - held);
    const skipped = Math.min(skip, free);
    skip -= skipped;
    const taken = Math.min(rest, free - skipped);
    if (taken > 0) {
      parts.push({
        paymentIntentId: charge.paymentIntentId,
        amount: taken,
        idempotencyKey: `refund:${charge.paymentIntentId}:${charge.refunded}:${held + skipped}:${failures}:${taken}`,
      });
    }
    rest -= taken;
  }
  return parts;
}

const stripeReason = (reason: RefundReason): RefundRequest['reason'] =>
  reason === 'other' ? null : reason;

/** Makes the plan's unpaid installments unpayable: a student could still pay them through Stripe's link. */
export async function voidOpenInvoices(
  deps: PaymentDeps,
  scope: StripeScope,
  subscriptionId: string,
): Promise<void> {
  for (const invoice of await askStripe(() => deps.gateway.openInvoices(scope, subscriptionId))) {
    await askStripe(() => deps.gateway.voidInvoice(scope, invoice.id));
  }
}

/**
 * Stops an unfinished installment plan: nothing more is charged, once everything paid is refunded or the creator
 * cancels it. Asks Stripe first,
 * so a plan already stopped is left alone and a job tried again asks nothing twice.
 */
export async function stopPlan(
  context: TenantContext,
  deps: PaymentDeps,
  order: OrderRow,
  scope: NonNullable<Awaited<ReturnType<typeof stripeScope>>>,
): Promise<void> {
  const subscriptionId = order.subscriptionId;
  if (!subscriptionId || order.paidInstallments >= order.installments) return;
  const subscription = await askStripe(() =>
    deps.gateway.retrieveSubscription(scope, subscriptionId),
  );
  if (subscription.status !== 'canceled') {
    await askStripe(() => deps.gateway.cancelSubscription(scope, subscriptionId));
  }
  // The plan is stopped and Stripe takes nothing more by itself, so a failure here does not undo what the caller did.
  await voidOpenInvoices(deps, scope, subscriptionId).catch((error: unknown) => {
    if (!(error instanceof PaymentError)) throw error;
    console.error('Unpaid installments of a stopped plan were not voided:', error.code);
  });
}

/** Who cancelled a plan that a refund of everything stopped, instead of a user's id. */
export const STOPPED_BY_REFUND = 'refund';

/**
 * Stops a running plan because everything paid is refunded. Marked, unlike a plan Stripe gave up: if the refund
 * fails, the buyer keeps what they paid for (`givesAccess`, ADR 0045).
 */
export async function stopRefundedPlan(
  context: TenantContext,
  deps: PaymentDeps,
  order: OrderRow,
  scope: StripeScope,
): Promise<void> {
  await stopMarked(context, deps, order, scope, STOPPED_BY_REFUND);
}

/** Who cancelled a plan that a lost dispute stopped, instead of a user's id. */
export const STOPPED_BY_DISPUTE = 'dispute';

/**
 * Stops a running plan because one of its payments was lost to a dispute (ADR 0048): the buyer has no access, so
 * nothing more is charged. Marked, so what they paid for opens again if the dispute is won after all.
 */
export const stopDisputedPlan = (
  context: TenantContext,
  deps: PaymentDeps,
  order: OrderRow,
  scope: StripeScope,
): Promise<void> => stopMarked(context, deps, order, scope, STOPPED_BY_DISPUTE);

async function stopMarked(
  context: TenantContext,
  deps: PaymentDeps,
  order: OrderRow,
  scope: StripeScope,
  by: string,
): Promise<void> {
  await stopPlan(context, deps, order, scope);
  const running = order.status === 'paid' || order.status === 'partially-refunded';
  if (!running || order.paidInstallments >= order.installments) return;
  order.canceledBy ??= by;
  await context.em.flush();
}

/**
 * Refunds an order through Stripe, in part or whole (the dialog of mockup OrderDetail, ADR 0037). The refund is kept
 * and holds its amount before Stripe is asked, under the order's lock: two refunds at once never take the same
 * money, and Stripe's confirmation waits for it. When Stripe fails, the caller's transaction rolls it back, so the
 * refund can be asked again. The amount comes from the newest payments first; a refund of everything left also stops
 * an unfinished installment plan. The order changes when Stripe confirms (`reconcileRefunds`).
 */
export async function refundOrder(
  context: TenantContext,
  deps: PaymentDeps,
  orderId: string,
  input: RefundInput = {},
): Promise<{ refundId: string }> {
  const parsed = REFUND_SCHEMA.safeParse(input);
  if (!parsed.success) throw new PaymentError('invalid-refund');
  const { reason, note, closeAccess, requestedBy } = parsed.data;
  assertId(orderId);
  const { em, tenantId } = context;
  const order = await em.findOne(
    PaymentOrder,
    { id: orderId },
    { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true },
  );
  if (!order) throw new PaymentError('not-found');
  const { charges, parts, unassigned: heldAnywhere, left } = await refundState(context, order);
  if (left <= 0) throw new PaymentError('not-refundable');
  const amount = parsed.data.amount ?? left;
  if (amount > left) throw new PaymentError('refund-too-large');
  const scope = await stripeScope(context, deps);
  if (!scope) throw new PaymentError('not-ready');

  const whole = amount === left;
  // With money under a dispute, the order does not become refunded whole, so its status alone would leave the access open.
  const closing =
    closeAccess ||
    (whole && charges.some(({ disputes }) => disputes.some(({ state }) => state === 'open')));
  const refund = em.create(PaymentRefund, {
    tenantId,
    order,
    amount,
    confirmed: 0,
    failed: 0,
    parts: [],
    reason,
    note,
    closeAccess: whole || closeAccess,
    closedAccess: closing && !order.accessClosed,
    source: 'panel',
    requestedBy: requestedBy ?? null,
    confirmedAt: null,
    failedAt: null,
    notifiedAt: null,
  });
  if (closing) order.accessClosed = true;
  await em.flush();
  const made: RefundPart[] = [];
  for (const part of partsOf(charges, parts, heldAnywhere, amount)) {
    const { id } = await askStripe(() =>
      deps.gateway.refund(scope, {
        ...part,
        reason: stripeReason(reason),
      }),
    );
    // On its way whatever Stripe answers: its event moves the order, in one place (`reconcileRefunds`).
    const { paymentIntentId, amount: taken } = part;
    made.push({ id, paymentIntentId, amount: taken, status: 'pending' });
  }
  refund.parts = made;
  await em.flush();
  if (whole) await stopRefundedPlan(context, deps, order, scope);
  return { refundId: refund.id };
}

/** What a refund's parts say of it now. */
function settle(refund: RefundRow, now: Date): void {
  const of = (status: RefundPart['status']) =>
    sum(refund.parts.filter((part) => part.status === status).map((part) => part.amount));
  refund.confirmed = of('succeeded');
  refund.failed = of('failed');
  const settled = refund.confirmed + refund.failed >= refund.amount;
  refund.confirmedAt = settled && refund.confirmed > 0 ? (refund.confirmedAt ?? now) : null;
  refund.failedAt = refund.failed > 0 ? (refund.failedAt ?? now) : null;
}

/**
 * Brings the order's refunds in line with Stripe's refunds of one payment (ADR 0045; the order locked): each of
 * Stripe's refunds belongs to the panel's refund that keeps its id, and one that belongs to none was made in Stripe's
 * dashboard and is kept as such. A refund that failed no longer closes the access it was asked to close. Gives how
 * many refunds became confirmed: each is announced, as each is told to the buyer.
 */
export async function reconcileRefunds(
  { em, tenantId }: TenantContext,
  order: OrderRow,
  paymentIntentId: string,
  views: readonly RefundView[],
): Promise<number> {
  const rows = await em.find(
    PaymentRefund,
    { order: order.id },
    { orderBy: { createdAt: 'asc', id: 'asc' } },
  );
  const now = new Date();
  let confirmed = 0;
  for (const { id, amount, status } of views) {
    const part: RefundPart = { id, paymentIntentId, amount, status };
    const row =
      rows.find((each) => each.parts.some((known) => known.id === id)) ??
      // Kept before refunds had Stripe's ids: the earliest that waits for that much, or was confirmed as just that.
      rows.find((each) =>
        each.confirmedAt
          ? each.parts.length === 0 && each.amount === amount
          : unassigned(each) >= amount,
      );
    if (!row) {
      const found = em.create(PaymentRefund, {
        tenantId,
        order,
        amount,
        confirmed: 0,
        failed: 0,
        parts: [part],
        reason: null,
        note: null,
        closeAccess: false,
        closedAccess: false,
        source: 'stripe',
        requestedBy: null,
        confirmedAt: null,
        failedAt: null,
        notifiedAt: null,
      });
      settle(found, now);
      if (found.confirmedAt) confirmed += 1;
      rows.push(found);
      continue;
    }
    row.parts = [...row.parts.filter((known) => known.id !== id), part];
    // Its other parts are not known yet: what is recorded of it stands.
    if (unassigned(row) > 0) continue;
    const wasConfirmed = row.confirmedAt;
    settle(row, now);
    if (row.confirmedAt && !wasConfirmed) confirmed += 1;
  }
  // Closed by a refund, and every refund that was to close it failed: nothing came back to the buyer.
  if (
    rows.some((row) => row.closedAccess) &&
    !rows.some((row) => row.closeAccess && row.failed < row.amount)
  ) {
    order.accessClosed = false;
    for (const row of rows) row.closedAccess = false;
  }
  await em.flush();
  return confirmed;
}

/** The order's payments and refunds, or null when the platform has no such order. */
export async function orderPayments(
  context: TenantContext,
  orderId: string,
): Promise<OrderPayments | null> {
  const order = await requireOrder(context, orderId).catch((error: unknown) => {
    if (error instanceof PaymentError) return null;
    throw error;
  });
  if (!order) return null;
  const { charges, left } = await refundState(context, order);
  const refunds = await context.em.find(
    PaymentRefund,
    { order: order.id },
    { orderBy: { createdAt: 'asc', id: 'asc' } },
  );
  return {
    charges: [...charges].reverse().map(({ paymentIntentId, amount, refunded, createdAt }) => ({
      paymentIntentId,
      amount,
      refunded,
      createdAt,
    })),
    refunds: refunds.map(recordOf),
    disputes: charges
      .flatMap((charge) => charge.disputes)
      .map(({ createdAt, ...dispute }) => ({ ...dispute, createdAt: new Date(createdAt) }))
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()),
    refundable: left,
    endedAt: order.endedAt ?? null,
  };
}

/** The order's refunds Stripe confirmed whose buyer was not told yet (the refund email), the earliest first, locked. */
export async function refundsToNotify(
  { em }: TenantContext,
  orderId: string,
): Promise<RefundRecord[]> {
  if (!z.uuid().safeParse(orderId).success) return [];
  // The order first, as Stripe's events do: the other way round, the two wait for each other.
  await em.findOne(
    PaymentOrder,
    { id: orderId },
    { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true },
  );
  const rows = await em.find(
    PaymentRefund,
    { order: orderId, confirmedAt: { $ne: null }, notifiedAt: null },
    // Locked until the job's transaction ends: a second job waits, then finds them told.
    { orderBy: { createdAt: 'asc', id: 'asc' }, lockMode: LockMode.PESSIMISTIC_WRITE },
  );
  return rows.map(recordOf);
}

/** The buyer was told of the refund. */
export async function markRefundNotified({ em }: TenantContext, refundId: string): Promise<void> {
  if (!z.uuid().safeParse(refundId).success) return;
  const row = await em.findOne(PaymentRefund, { id: refundId });
  if (!row || row.notifiedAt) return;
  row.notifiedAt = new Date();
  await em.flush();
}

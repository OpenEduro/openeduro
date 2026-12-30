import { LockMode, type InferEntity } from '@mikro-orm/core';
import type { TenantContext } from '@openeduro/platform';
import { z } from 'zod';
import { stripeScope, type PaymentDeps } from './accounts';
import { PaymentCharge, PaymentOrder, PaymentRefund } from './entity';
import { PaymentError, assertId } from './errors';
import type { RefundRequest, StripeScope } from './gateway';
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
  /** When Stripe reported all of it; null while it waits. */
  confirmedAt: Date | null;
  notifiedAt: Date | null;
}

/** An order's payments and refunds (mockup OrderDetail), and what is left to refund. */
export interface OrderPayments {
  /** Stripe's payments, the earliest first: the payment, or each installment. */
  charges: { paymentIntentId: string; amount: number; refunded: number; createdAt: Date }[];
  refunds: RefundRecord[];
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
  confirmedAt: row.confirmedAt ?? null,
  notifiedAt: row.notifiedAt ?? null,
});

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);

/** The order's payments, the newest first, and what its refunds not confirmed yet hold of them. */
async function refundState({ em }: TenantContext, order: OrderRow) {
  const charges = await em.find(
    PaymentCharge,
    { order: order.id },
    { orderBy: { createdAt: 'desc', id: 'asc' } },
  );
  const waiting = await em.find(PaymentRefund, { order: order.id, confirmedAt: null });
  const held = sum(waiting.map((row) => row.amount - row.confirmed));
  const left = sum(charges.map((charge) => charge.amount - charge.refunded)) - held;
  return {
    charges,
    held,
    left: REFUNDABLE.includes(order.status) ? Math.max(0, left) : 0,
  };
}

/**
 * The parts of each payment a refund takes, the newest payment first. Refunds not confirmed yet took the newest
 * payments too, so what they hold is passed over first.
 *
 * Each part's idempotency key comes from the order's state, not from the refund's row: a refund over several payments
 * that fails halfway rolls its row back, though Stripe already refunded the first parts. Tried again in the same state
 * (Stripe's events not in yet), it sends the same keys and Stripe answers with what it refunded, refunding nothing
 * twice. Any refund that went through changes the state (what is held or refunded), so the next one gets new keys.
 */
function partsOf(charges: readonly ChargeRow[], held: number, amount: number) {
  const parts: { paymentIntentId: string; amount: number; idempotencyKey: string }[] = [];
  let skip = held;
  let rest = amount;
  for (const charge of charges) {
    const free = charge.amount - charge.refunded;
    const skipped = Math.min(skip, free);
    skip -= skipped;
    const taken = Math.min(rest, free - skipped);
    if (taken > 0) {
      parts.push({
        paymentIntentId: charge.paymentIntentId,
        amount: taken,
        idempotencyKey: `refund:${charge.paymentIntentId}:${charge.refunded}:${skipped}:${taken}`,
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

/**
 * Refunds an order through Stripe, in part or whole (the dialog of mockup OrderDetail, ADR 0037). The refund is kept
 * and holds its amount before Stripe is asked, under the order's lock: two refunds at once never take the same
 * money, and Stripe's confirmation waits for it. When Stripe fails, the caller's transaction rolls it back, so the
 * refund can be asked again. The amount comes from the newest payments first; a refund of everything left also stops
 * an unfinished installment plan. The order changes when Stripe confirms (`charge.refunded`).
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
  const { charges, held, left } = await refundState(context, order);
  if (left <= 0) throw new PaymentError('not-refundable');
  const amount = parsed.data.amount ?? left;
  if (amount > left) throw new PaymentError('refund-too-large');
  const scope = await stripeScope(context, deps);
  if (!scope) throw new PaymentError('not-ready');

  const whole = amount === left;
  const refund = em.create(PaymentRefund, {
    tenantId,
    order,
    amount,
    confirmed: 0,
    reason,
    note,
    closeAccess: whole || closeAccess,
    source: 'panel',
    requestedBy: requestedBy ?? null,
    confirmedAt: null,
    notifiedAt: null,
  });
  if (closeAccess) order.accessClosed = true;
  await em.flush();
  for (const part of partsOf(charges, held, amount)) {
    await askStripe(() =>
      deps.gateway.refund(scope, {
        ...part,
        reason: stripeReason(reason),
      }),
    );
  }
  if (whole) await stopPlan(context, deps, order, scope);
  return { refundId: refund.id };
}

/**
 * Stripe reported `amount` more refunded on the order (`charge.refunded`, the order locked): it confirms the panel's
 * refunds that wait, the earliest first; what none accounts for was refunded in Stripe's dashboard and is kept as such.
 */
export async function recordRefunded(
  { em, tenantId }: TenantContext,
  order: OrderRow,
  amount: number,
): Promise<void> {
  const waiting = await em.find(
    PaymentRefund,
    { order: order.id, confirmedAt: null },
    { orderBy: { createdAt: 'asc', id: 'asc' } },
  );
  const now = new Date();
  let rest = amount;
  for (const refund of waiting) {
    const taken = Math.min(rest, refund.amount - refund.confirmed);
    refund.confirmed += taken;
    if (refund.confirmed >= refund.amount) refund.confirmedAt = now;
    rest -= taken;
  }
  if (rest > 0) {
    em.create(PaymentRefund, {
      tenantId,
      order,
      amount: rest,
      confirmed: rest,
      reason: null,
      note: null,
      closeAccess: false,
      source: 'stripe',
      requestedBy: null,
      confirmedAt: now,
      notifiedAt: null,
    });
  }
  await em.flush();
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

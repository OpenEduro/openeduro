/**
 * Rules of the payments module (PLAN 3, ADR 0030). Browser-safe: the panel's and the checkout's screens use them too.
 */

/**
 * How a platform takes payments: through the installation's Stripe Connect platform (`connect`, its own Stripe
 * account linked to it), or with its own Stripe keys (`keys`, a self-hosted installation without a Connect platform).
 * Either way the money goes to the creator's own Stripe account, and the installation takes no fee (invariant 9).
 */
export const PAYMENT_MODES = ['connect', 'keys'] as const;
export type PaymentMode = (typeof PAYMENT_MODES)[number];

/** The states of mockup SettingsPayments and of the onboarding step "Płatności". */
export const ACCOUNT_STATES = ['not-connected', 'verifying', 'connected', 'needs-action'] as const;
export type AccountState = (typeof ACCOUNT_STATES)[number];

export const PAYMENT_METHODS = ['card', 'blik', 'p24'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const CURRENCIES = ['PLN', 'EUR'] as const;
export type Currency = (typeof CURRENCIES)[number];

/** A course may be paid in 2 to 12 monthly installments, by card only. */
/**
 * The largest amount an order can hold, in minor units: the integer column's ceiling (21,474,836.47). No other limit:
 * the payment provider sets its own (ADR 0032).
 */
export const AMOUNT_MAX = 2_147_483_647;

export const INSTALLMENTS_MIN = 2;
export const INSTALLMENTS_MAX = 12;

export const ORDER_STATUSES = [
  'pending',
  'paid',
  'partially-refunded',
  'refunded',
  'failed',
  'canceled',
  'expired',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

/**
 * The tabs of the orders list (mockup Orders, ADR 0037) and the statuses each shows: `all` leaves abandoned checkouts
 * (`expired`) out, as nothing was paid; `failed` holds installment plans given up (`canceled`) too.
 */
export const ORDER_TABS = {
  all: ['pending', 'paid', 'partially-refunded', 'refunded', 'failed', 'canceled'],
  paid: ['paid'],
  pending: ['pending'],
  failed: ['failed', 'canceled'],
  refunded: ['refunded', 'partially-refunded'],
} as const satisfies Record<string, readonly OrderStatus[]>;
export type OrderTab = keyof typeof ORDER_TABS;
export const ORDER_TAB_NAMES = Object.keys(ORDER_TABS) as OrderTab[];

/** A page of the orders list. */
export const ORDERS_PAGE_SIZE = 20;

/**
 * Why an order is refunded (the dialog of mockup OrderDetail): Stripe's own reasons, or `other`, which Stripe gets no
 * reason for and which needs a description.
 */
export const REFUND_REASONS = [
  'requested_by_customer',
  'duplicate',
  'fraudulent',
  'other',
] as const;
export type RefundReason = (typeof REFUND_REASONS)[number];
export const REFUND_NOTE_MIN = 5;
export const REFUND_NOTE_MAX = 300;

/** Who a refund came from: the panel, or Stripe's dashboard (known when Stripe reports it). */
export type RefundSource = 'panel' | 'stripe';

/** What the module reads of a Stripe account (the fields of Stripe's Account object it needs). */
export interface StripeAccountView {
  id: string;
  /** The platform the installation's Connect platform created the account for (its metadata); null otherwise. */
  tenantId?: string | null;
  detailsSubmitted: boolean;
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
  currentlyDue: readonly string[];
  pastDue: readonly string[];
  pendingVerification: readonly string[];
  disabledReason: string | null;
  /** Capability name → its status (`active`, `pending`, `inactive`, `unrequested`). */
  capabilities: Readonly<Record<string, string>>;
}

const VERIFYING_REASONS = new Set(['requirements.pending_verification', 'under_review', 'listed']);

/**
 * The account's state for the creator (Stripe's guidance on handling verification): it takes payments
 * (`connected`), Stripe checks what was sent (`verifying`), or the creator has something to do (`needs-action`).
 */
export function accountStateOf(account: StripeAccountView | null): AccountState {
  if (!account) return 'not-connected';
  if (account.pastDue.length > 0) return 'needs-action';
  if (account.chargesEnabled) return 'connected';
  if (!account.detailsSubmitted || account.currentlyDue.length > 0) return 'needs-action';
  if (
    account.pendingVerification.length > 0 ||
    (account.disabledReason !== null && VERIFYING_REASONS.has(account.disabledReason))
  ) {
    return 'verifying';
  }
  return 'needs-action';
}

/**
 * The account as a platform's own test keys use it (ADR 0051). Stripe never activates a sandbox's account, though it
 * takes test payments, and reports its capabilities as `pending`, later as `inactive`: once the business details are
 * there, every capability the account asked for counts as active. An activated account is left as Stripe reports it.
 */
export function asTestAccount(account: StripeAccountView): StripeAccountView {
  if (!account.detailsSubmitted || account.chargesEnabled) return account;
  return {
    ...account,
    chargesEnabled: true,
    pastDue: [],
    capabilities: Object.fromEntries(
      Object.entries(account.capabilities).map(([name, status]) => [
        name,
        status === 'unrequested' ? status : 'active',
      ]),
    ),
  };
}

const CAPABILITIES: Readonly<Record<PaymentMethod, string>> = {
  card: 'card_payments',
  blik: 'blik_payments',
  p24: 'p24_payments',
};

/** The payment methods the account can take now: their capability is active. */
export function activeMethods(account: StripeAccountView): PaymentMethod[] {
  return PAYMENT_METHODS.filter(
    (method) => account.capabilities[CAPABILITIES[method]] === 'active',
  );
}

/**
 * The methods a checkout offers: BLIK takes PLN only; installments are paid by card, as BLIK (one-time here) and
 * Przelewy24 cannot be charged again.
 */
export function methodsFor(
  active: readonly PaymentMethod[],
  currency: Currency,
  installments: number,
): PaymentMethod[] {
  if (installments > 1) return active.filter((method) => method === 'card');
  return active.filter((method) => method !== 'blik' || currency === 'PLN');
}

/**
 * A price split into monthly installments in minor units: equal parts, the first taking what does not divide, so they
 * always add up to the price.
 */
export function installmentAmounts(total: number, count: number): number[] {
  const part = Math.floor(total / count);
  const first = total - part * (count - 1);
  return [first, ...Array.from({ length: count - 1 }, () => part)];
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** How far into the month after the last installment a plan ends: past that renewal, well before the next one. */
const PLAN_END_DAYS = 15;

/**
 * When an installment plan started at `start` ends (Stripe's `cancel_at`): halfway into the month after its last
 * installment. Stripe renews on the start's day, or the last day of a shorter month, so adding whole months to the
 * 29th–31st would overflow into the next month and let one more installment through.
 */
export function installmentsEnd(start: Date, count: number): Date {
  return new Date(installmentDue(start, count - 1).getTime() + PLAN_END_DAYS * DAY_MS);
}

/** When the installment after `paid` ones is due: monthly from `start`, on its day or a shorter month's last day. */
export function installmentDue(start: Date, paid: number): Date {
  const due = new Date(start);
  due.setUTCDate(1);
  due.setUTCMonth(due.getUTCMonth() + paid);
  const daysInMonth = new Date(
    Date.UTC(due.getUTCFullYear(), due.getUTCMonth() + 1, 0),
  ).getUTCDate();
  due.setUTCDate(Math.min(start.getUTCDate(), daysInMonth));
  return due;
}

/** How long an unpaid installment leaves access open, and how long before its end the student is reminded (ADR 0039). */
export const OVERDUE_GRACE_DAYS = 14;
const OVERDUE_REMINDER_DAYS = 3;

export const accessSuspendedAt = (overdueSince: Date): Date =>
  new Date(overdueSince.getTime() + OVERDUE_GRACE_DAYS * DAY_MS);

export const overdueReminderAt = (overdueSince: Date): Date =>
  new Date(overdueSince.getTime() + (OVERDUE_GRACE_DAYS - OVERDUE_REMINDER_DAYS) * DAY_MS);

/** The tabs of the installments list, and what a plan is in it: `suspended` is overdue with its access suspended. */
export const PLAN_TAB_NAMES = ['all', 'active', 'overdue', 'canceled'] as const;
export type PlanTab = (typeof PLAN_TAB_NAMES)[number];
export type PlanState = 'active' | 'overdue' | 'suspended' | 'completed' | 'canceled' | 'refunded';

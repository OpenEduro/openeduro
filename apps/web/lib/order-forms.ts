// Browser-safe: the orders list and the refund dialog import this file, so it takes only the rules of payments.
import {
  ORDER_TAB_NAMES,
  REFUND_NOTE_MAX,
  REFUND_NOTE_MIN,
  REFUND_REASONS,
  type OrderStatus,
  type OrderTab,
  type RefundReason,
} from '@openeduro/payments/rules';
import { calendarDay } from './calendar';
import { errorNamed, searchTerm } from './course-forms';
import { CSV_BOM, csvRow } from './csv';
import { parseMoney } from './price-forms';

// Mockups Orders and OrderDetail (PLAN 3, ADR 0037): the list's address, the refund dialog as the creator fills it
// (checked again by payments' REFUND_SCHEMA), and the list's CSV.

export const ORDERS_PATH = '/admin/orders';

export interface OrderListState {
  tab: OrderTab;
  query: string;
  page: number;
}

const single = (value: string | string[] | undefined): string =>
  (Array.isArray(value) ? value[0] : value) ?? '';

export function orderListParams(
  params: Record<string, string | string[] | undefined>,
): OrderListState {
  const tab = ORDER_TAB_NAMES.find((name) => name === single(params.tab)) ?? 'all';
  const page = Number.parseInt(single(params.page), 10);
  return {
    tab,
    query: searchTerm(single(params.q)),
    page: Number.isSafeInteger(page) && page > 1 ? page : 1,
  };
}

function listSearch(state: OrderListState, withPage: boolean): string {
  const params = new URLSearchParams();
  if (state.tab !== 'all') params.set('tab', state.tab);
  if (state.query) params.set('q', state.query);
  if (withPage && state.page > 1) params.set('page', String(state.page));
  const search = params.toString();
  return search ? `?${search}` : '';
}

export const orderListHref = (state: OrderListState): string =>
  `${ORDERS_PATH}${listSearch(state, true)}`;

/** "Eksport CSV": the tab and the search shown, every page. */
export const ordersCsvHref = (state: OrderListState): string =>
  `${ORDERS_PATH}/csv${listSearch(state, false)}`;

export const STATUS_BADGES: Record<
  OrderStatus,
  'success' | 'info' | 'warning' | 'danger' | 'neutral'
> = {
  paid: 'success',
  pending: 'info',
  'partially-refunded': 'warning',
  refunded: 'neutral',
  failed: 'danger',
  canceled: 'danger',
  expired: 'neutral',
};

export type MethodKey = 'card' | 'blik' | 'p24' | 'other' | 'none';

/** How the panel names a payment method: Stripe's types it knows, any other as it is, or "—" when unknown. */
export function methodKey(method: string | null): MethodKey {
  if (method === null) return 'none';
  return method === 'card' || method === 'blik' || method === 'p24' ? method : 'other';
}

export interface RefundValues {
  /** "Kwota zwrotu", as typed. */
  amount: string;
  reason: RefundReason | '';
  /** "Opis powodu": needed for "Inny". */
  note: string;
  /** "Odbierz dostęp po zwrocie": asked only for a refund in part. */
  closeAccess: boolean;
  /** "Rozumiem, że zwrotu nie można cofnąć". */
  confirm: boolean;
}

export type RefundField = 'amount' | 'reason' | 'note' | 'confirm';

export type RefundFieldError =
  | { key: 'amountRequired' | 'amountFormat' | 'amountMin' | 'amountMax' }
  | { key: 'reasonRequired' | 'confirmRequired' }
  | { key: 'noteMin'; values: { min: number } }
  | { key: 'noteMax'; values: { max: number; length: number } };

export type RefundFieldErrors = Partial<Record<RefundField, RefundFieldError>>;

const MINOR_PER_MAJOR = 100;

/** An amount in minor units as the field shows it: `497`, `10.50`. */
const amountText = (minor: number) =>
  minor % MINOR_PER_MAJOR === 0
    ? String(minor / MINOR_PER_MAJOR)
    : (minor / MINOR_PER_MAJOR).toFixed(2);

/** The dialog as it opens: everything left to refund, the rest to choose. */
export function newRefundValues(refundable: number): RefundValues {
  return {
    amount: amountText(refundable),
    reason: '',
    note: '',
    closeAccess: false,
    confirm: false,
  };
}

function amountError(text: string, refundable: number): RefundFieldError | undefined {
  if (text.trim() === '') return { key: 'amountRequired' };
  const amount = parseMoney(text);
  if (amount === null) return { key: 'amountFormat' };
  if (amount < 1) return { key: 'amountMin' };
  if (amount > refundable) return { key: 'amountMax' };
  return undefined;
}

function noteError(values: RefundValues): RefundFieldError | undefined {
  const length = values.note.trim().length;
  if (length > REFUND_NOTE_MAX) return { key: 'noteMax', values: { max: REFUND_NOTE_MAX, length } };
  if (values.reason === 'other' && length < REFUND_NOTE_MIN) {
    return { key: 'noteMin', values: { min: REFUND_NOTE_MIN } };
  }
  return undefined;
}

/** The dialog's errors, by field (mockup OrderDetail's rules). */
export function refundErrors(values: RefundValues, refundable: number): RefundFieldErrors {
  const errors: RefundFieldErrors = {};
  const amount = amountError(values.amount, refundable);
  if (amount) errors.amount = amount;
  if (!REFUND_REASONS.some((reason) => reason === values.reason)) {
    errors.reason = { key: 'reasonRequired' };
  }
  const note = noteError(values);
  if (note) errors.note = note;
  if (!values.confirm) errors.confirm = { key: 'confirmRequired' };
  return errors;
}

/** Whether the amount typed is less than what is left: only then may access stay. */
export function isPartialRefund(values: RefundValues, refundable: number): boolean {
  const amount = parseMoney(values.amount);
  return amount !== null && amount < refundable;
}

/** What the action sends to payments' `refundOrder`, once the dialog has no errors. */
export function refundPayload(
  values: RefundValues,
  refundable: number,
): { amount: number; reason: RefundReason; note: string | null; closeAccess: boolean } {
  return {
    amount: parseMoney(values.amount) ?? 0,
    reason: values.reason === '' ? 'other' : values.reason,
    note: values.note.trim() || null,
    closeAccess: !isPartialRefund(values, refundable) || values.closeAccess,
  };
}

export type RefundNotice =
  'not-refundable' | 'refund-too-large' | 'not-ready' | 'stripe-unreachable' | 'unexpected';

const NOTICES: readonly RefundNotice[] = [
  'not-refundable',
  'refund-too-large',
  'not-ready',
  'stripe-unreachable',
];

/** What a refused refund shows above the dialog's fields. */
export function refundFailure(error: unknown): RefundNotice {
  const code = errorNamed(error, 'PaymentError')?.code;
  return NOTICES.find((notice) => notice === code) ?? 'unexpected';
}

/** An order as the CSV needs it. */
export interface CsvOrder {
  number: number;
  buyer: { name: string; email: string };
  items: readonly { title: string }[];
  total: number;
  refunded: number;
  currency: string;
  method: string | null;
  status: OrderStatus;
  createdAt: Date;
  paidAt: Date | null;
}

export interface OrdersCsvLabels {
  header: readonly string[];
  status: (status: OrderStatus) => string;
  method: (method: string) => string;
}

/** The columns of the CSV, in order; the web names them in the creator's language. */
export const ORDERS_CSV_COLUMNS = [
  'number',
  'buyer',
  'email',
  'items',
  'total',
  'refunded',
  'currency',
  'method',
  'status',
  'date',
] as const;

const major = (minor: number) => (minor / MINOR_PER_MAJOR).toFixed(2);

/** "Eksport CSV" of mockup Orders: the orders found, with the day each was paid (or placed) in the platform's zone. */
export function ordersCsv(
  orders: readonly CsvOrder[],
  labels: OrdersCsvLabels,
  timeZone: string,
): string {
  const lines = orders.map((order) =>
    csvRow([
      String(order.number),
      order.buyer.name,
      order.buyer.email,
      order.items.map((item) => item.title).join(', '),
      major(order.total),
      major(order.refunded),
      order.currency,
      order.method ? labels.method(order.method) : '',
      labels.status(order.status),
      calendarDay(order.paidAt ?? order.createdAt, timeZone),
    ]),
  );
  return `${CSV_BOM}${csvRow(labels.header)}${lines.join('')}`;
}

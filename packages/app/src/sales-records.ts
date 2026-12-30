import {
  PAID_ORDERS_CSV_COLUMNS,
  formatAmount,
  localDate,
  orderBillings,
  orderDocuments,
  type PaidOrdersCsvColumn,
} from '@openeduro/invoicing';
import { getSeller } from '@openeduro/organization';
import { paidOrders, type OrderDetail } from '@openeduro/payments';
import type { TenantContext } from '@openeduro/platform';
import { z } from 'zod';
import { platformTimeZone } from './invoices';

/**
 * The sales record (ewidencja sprzedaży) of a seller outside VAT registration and the CSV of paid orders for every
 * seller (PLAN 3 invoicing, ADR 0033), from payments' paid orders and invoicing's billing data and documents. Days
 * are the platform's calendar days.
 */

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** How far the wall clock of a time zone is ahead of UTC at a moment, in milliseconds. */
function offsetAt(instant: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(instant));
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((each) => each.type === type)?.value ?? 0);
  const wall = Date.UTC(
    part('year'),
    part('month') - 1,
    part('day'),
    part('hour'),
    part('minute'),
    part('second'),
  );
  return wall - Math.floor(instant / 1000) * 1000;
}

const ymd = (date: string) => date.split('-').map(Number) as [number, number, number];

/** The moment a calendar day (`YYYY-MM-DD`) starts in a time zone, daylight saving time included. */
export function startOfLocalDay(date: string, timeZone: string): Date {
  const [year, month, day] = ymd(date);
  const wall = Date.UTC(year, month - 1, day);
  // Twice: the offset at the first guess may differ from the offset at midnight around a DST change.
  const guess = wall - offsetAt(wall, timeZone);
  return new Date(wall - offsetAt(guess, timeZone));
}

/** The calendar day after `date`. */
function nextDay(date: string): string {
  const [year, month, day] = ymd(date);
  return new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
}

/** What an order brings in: its total less its refunds. */
const netOf = (order: OrderDetail) => order.total - order.refunded;

export const SALES_RECORD_SCHEMA = z.object({
  year: z.number().int().min(2000).max(2100),
  quarter: z.number().int().min(1).max(4),
});
export type SalesRecordInput = z.input<typeof SALES_RECORD_SCHEMA>;

export interface SalesRecordDay {
  /** The platform's calendar day, `YYYY-MM-DD`. */
  date: string;
  /** The day's paid orders, less their refunds, in minor units. */
  amount: number;
  /** The quarter's running total up to and with this day. */
  total: number;
}

export interface SalesRecord {
  year: number;
  quarter: number;
  timeZone: string;
  /** One record per currency the platform sold in (no conversion), days with sales only. */
  currencies: { currency: string; days: SalesRecordDay[]; total: number }[];
}

/**
 * The quarter's sales record of a seller outside VAT registration ("Ewidencja sprzedaży"): each day's paid orders less
 * their refunds, with the quarter's running total. A refund counts on the day its order was paid. No revenue-limit
 * warning (developer's decision, ADR 0033).
 */
export async function salesRecord(
  context: TenantContext,
  input: SalesRecordInput,
): Promise<SalesRecord> {
  const { year, quarter } = SALES_RECORD_SCHEMA.parse(input);
  const timeZone = await platformTimeZone(context);
  const month = (quarter - 1) * 3 + 1;
  const first = `${year}-${String(month).padStart(2, '0')}-01`;
  const after =
    quarter === 4 ? `${year + 1}-01-01` : `${year}-${String(month + 3).padStart(2, '0')}-01`;
  const orders = await paidOrders(context, {
    from: startOfLocalDay(first, timeZone),
    to: startOfLocalDay(after, timeZone),
  });

  const byCurrency = new Map<string, Map<string, number>>();
  for (const order of orders) {
    if (!order.paidAt) continue;
    const days = byCurrency.get(order.currency) ?? new Map<string, number>();
    const date = localDate(order.paidAt, timeZone);
    days.set(date, (days.get(date) ?? 0) + netOf(order));
    byCurrency.set(order.currency, days);
  }
  const currencies = [...byCurrency.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, amounts]) => {
      let total = 0;
      const days = [...amounts.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, amount]) => {
          total += amount;
          return { date, amount, total };
        });
      return { currency, days, total };
    });
  return { year, quarter, timeZone, currencies };
}

/**
 * The quarter's sales record for the settings, or null: only a seller outside VAT registration keeps one (the others'
 * invoicing service does the books), so the settings show it only then.
 */
export async function sellerSalesRecord(
  context: TenantContext,
  input: SalesRecordInput,
): Promise<SalesRecord | null> {
  if ((await getSeller(context))?.kind !== 'private') return null;
  return salesRecord(context, input);
}

/** A spreadsheet starts a formula with these: such a cell is kept as text (CSV injection). */
const FORMULA = /^[=+\-@\t\r]/;
/** Spreadsheets of some languages (Polish too) split on semicolons, so a formula can also start after one, or after a line break. */
const FORMULA_INSIDE = /([;\t\r\n][\s"]*)(?=[=+\-@])/g;

function cell(value: string | number): string {
  const text = String(value);
  const inside = text.replace(FORMULA_INSIDE, "$1'");
  const safe = FORMULA.test(text) ? `'${inside}` : inside;
  return `"${safe.replaceAll('"', '""')}"`;
}

/** The file: UTF-8 with a byte order mark (Polish letters in spreadsheets) and CRLF lines (RFC 4180). */
const csvFile = (lines: readonly string[]) =>
  `\uFEFF${lines.map((line) => `${line}\r\n`).join('')}`;

/** The columns of the sales record's CSV, in order; the web names them in the creator's language. */
export const SALES_RECORD_CSV_COLUMNS = ['currency', 'date', 'amount', 'total'] as const;
export type SalesRecordCsvColumn = (typeof SALES_RECORD_CSV_COLUMNS)[number];

/** The sales record's CSV, or none: only a seller outside VAT registration keeps one (the others' service does). */
export type SalesRecordCsv = { status: 'ready'; csv: string } | { status: 'not-available' };

/**
 * The quarter's sales record as CSV, for a seller outside VAT registration only ("Ewidencja sprzedaży"): one line per
 * currency and day with the day's sales and the quarter's running total, amounts in decimal from integer minor units.
 * Like the CSV of paid orders: UTF-8 with a byte order mark, CRLF lines, every cell quoted and kept as text.
 */
export async function salesRecordCsv(
  context: TenantContext,
  input: SalesRecordInput,
  {
    headers,
    delimiter = ',',
  }: { headers: Record<SalesRecordCsvColumn, string>; delimiter?: ',' | ';' },
): Promise<SalesRecordCsv> {
  const record = await sellerSalesRecord(context, input);
  if (!record) return { status: 'not-available' };
  const rows = record.currencies.flatMap(({ currency, days }) =>
    days.map((day) =>
      [currency, day.date, formatAmount(day.amount), formatAmount(day.total)]
        .map(cell)
        .join(delimiter),
    ),
  );
  const header = SALES_RECORD_CSV_COLUMNS.map((column) => cell(headers[column])).join(delimiter);
  return { status: 'ready', csv: csvFile([header, ...rows]) };
}

/** The longest period of one CSV, in days. */
export const PAID_ORDERS_CSV_MAX_DAYS = 366;

/** A period of the platform's calendar days, both included. */
export const PAID_ORDERS_RANGE_SCHEMA = z
  .object({ from: z.iso.date(), to: z.iso.date() })
  .refine(({ from, to }) => from <= to, { path: ['to'], message: 'before-from' })
  .refine(
    ({ from, to }) => (Date.parse(to) - Date.parse(from)) / MS_PER_DAY < PAID_ORDERS_CSV_MAX_DAYS,
    { path: ['to'], message: 'too-long' },
  );
export type PaidOrdersRange = z.input<typeof PAID_ORDERS_RANGE_SCHEMA>;

/** The most paid orders one CSV holds; a period with more is refused (`too-many-orders`), never cut short. */
export const PAID_ORDERS_CSV_MAX_ROWS = 10_000;

/** The CSV, or why there is none: the period has more paid orders than `max`, so the creator picks a shorter one. */
export type PaidOrdersCsv =
  { status: 'ready'; csv: string } | { status: 'too-many-orders'; max: number };

/**
 * The paid orders of a period as CSV ("Eksport CSV"), for every seller, and the only record without an invoicing
 * service: order number, paid date, buyer, billing data, items, total, refunded, currency and the documents' numbers
 * with the invoice's status. `headers` are the `invoicing` messages `csv.<column>` in the creator's language. UTF-8
 * with a byte order mark and CRLF lines, every cell quoted, so spreadsheets open it as it is. At most `maxRows` orders
 * (PAID_ORDERS_CSV_MAX_ROWS).
 */
export async function paidOrdersCsv(
  context: TenantContext,
  range: PaidOrdersRange,
  {
    headers,
    delimiter = ',',
    maxRows = PAID_ORDERS_CSV_MAX_ROWS,
  }: {
    headers: Record<PaidOrdersCsvColumn, string>;
    delimiter?: ',' | ';';
    maxRows?: number;
  },
): Promise<PaidOrdersCsv> {
  const { from, to } = PAID_ORDERS_RANGE_SCHEMA.parse(range);
  const timeZone = await platformTimeZone(context);
  const orders = await paidOrders(context, {
    from: startOfLocalDay(from, timeZone),
    to: startOfLocalDay(nextDay(to), timeZone),
    // One more than the file takes tells a period that is too long.
    limit: maxRows + 1,
  });
  if (orders.length > maxRows) return { status: 'too-many-orders', max: maxRows };
  const ids = orders.map((order) => order.id);
  const billings = await orderBillings(context, ids);
  const documents = await orderDocuments(context, ids);

  const rows = orders.map((order) => {
    const billing = billings.get(order.id);
    const billed = billing && (billing.kind === 'company' || billing.wantsInvoice) ? billing : null;
    const ofOrder = documents.get(order.id) ?? [];
    const values: Record<PaidOrdersCsvColumn, string | number> = {
      orderNumber: order.number,
      paidDate: order.paidAt ? localDate(order.paidAt, timeZone) : '',
      buyerName: order.buyer.name,
      buyerEmail: order.buyer.email,
      buyerKind: billing?.kind ?? '',
      companyName: billed?.kind === 'company' ? billed.name : '',
      taxId: billed?.kind === 'company' ? billed.taxId : '',
      address: billed ? `${billed.street}, ${billed.postalCode} ${billed.city}` : '',
      items: order.items.map((item) => item.title).join('; '),
      total: formatAmount(order.total),
      refunded: formatAmount(order.refunded),
      currency: order.currency,
      documentNumber: ofOrder.flatMap((document) => document.number ?? []).join('; '),
      documentStatus: ofOrder[0]?.status ?? '',
    };
    return PAID_ORDERS_CSV_COLUMNS.map((column) => cell(values[column])).join(delimiter);
  });
  const header = PAID_ORDERS_CSV_COLUMNS.map((column) => cell(headers[column])).join(delimiter);
  return { status: 'ready', csv: csvFile([header, ...rows]) };
}

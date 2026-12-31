import { raw } from '@mikro-orm/core';
import type { TenantContext } from '@openeduro/platform';
import { z } from 'zod';
import { PaymentCharge, PaymentOrder, PaymentOrderItem } from './entity';
import { withItems, type OrderDetail } from './orders';
import { ORDERS_PAGE_SIZE, ORDER_TABS, ORDER_TAB_NAMES, type Currency } from './rules';

/** At most this many orders in one read: a page, or the list's CSV. */
export const ORDERS_READ_MAX = 10_000;

const LIST_SCHEMA = z.object({
  tab: z.enum(ORDER_TAB_NAMES).default('all'),
  /** An order number (with or without `#`), or part of the buyer's name or email, or of an item's title. */
  query: z.string().max(200).default(''),
  /** Only this buyer's orders (mockup StudentDetail, ADR 0038). */
  buyerUserId: z.string().max(64).optional(),
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(ORDERS_READ_MAX).default(ORDERS_PAGE_SIZE),
});
export type OrderListQuery = z.input<typeof LIST_SCHEMA>;

export interface OrderList {
  orders: OrderDetail[];
  /** How many orders the tab and the search find, on all pages. */
  total: number;
}

const NUMBER = /^#?(\d{1,9})$/;

/** `text` as plain text for ILIKE: `%`, `_` and `\` lose their meaning. */
const containsPattern = (text: string) => `%${text.replace(/[\\%_]/g, '\\$&')}%`;

/** Which orders a search finds; null when it can find none. */
export async function searchFilter({ em }: TenantContext, query: string) {
  const text = query.trim();
  if (!text) return {};
  // PostgreSQL refuses a NUL in a text parameter, and no order holds one.
  if (text.includes('\u0000')) return null;
  const pattern = containsPattern(text);
  // A subquery: every order with a matching item, however many.
  const withTitle = em
    .createQueryBuilder(PaymentOrderItem, 'item')
    .select('item.order')
    .where({ title: { $ilike: pattern } });
  const number = NUMBER.exec(text)?.[1];
  return {
    $or: [
      { buyerName: { $ilike: pattern } },
      { buyerEmail: { $ilike: pattern } },
      { id: { $in: withTitle.getNativeQuery() } },
      ...(number ? [{ number: Number(number) }] : []),
    ],
  };
}

/**
 * The orders list (mockup Orders, ADR 0037): one tab's orders the search finds, the newest first, a page at a time,
 * with their items.
 */
export async function listOrders(
  context: TenantContext,
  query: OrderListQuery = {},
): Promise<OrderList> {
  const { tab, query: text, buyerUserId, page, pageSize } = LIST_SCHEMA.parse(query);
  const search = await searchFilter(context, text);
  if (!search) return { orders: [], total: 0 };
  const [orders, total] = await context.em.findAndCount(
    PaymentOrder,
    {
      status: { $in: [...ORDER_TABS[tab]] },
      ...(buyerUserId === undefined ? {} : { buyerUserId }),
      ...search,
    },
    {
      orderBy: { createdAt: 'desc', number: 'desc' },
      limit: pageSize,
      offset: (page - 1) * pageSize,
    },
  );
  return { orders: await withItems(context, orders), total };
}

/** Money taken in one currency. */
export interface Revenue {
  currency: Currency;
  amount: number;
}

/** Payments less what was refunded of them or lost to disputes (ADR 0048). */
const NET =
  'sum(greatest(charge.amount - charge.refunded - charge.dispute_lost, 0))::bigint as amount';

/**
 * What the platform was paid since `since`, less refunds and lost disputes, per currency (the header of mockup
 * Orders): Stripe's payments, so each installment counts when it is paid.
 */
export async function revenueSince({ em }: TenantContext, since: Date): Promise<Revenue[]> {
  const rows = await em
    .createQueryBuilder(PaymentCharge, 'charge')
    .join('charge.order', 'o')
    .select(['o.currency', raw(NET)])
    .where({ createdAt: { $gte: since } })
    .groupBy('o.currency')
    .orderBy({ 'o.currency': 'asc' })
    .execute<{ currency: string; amount: string | number }[]>();
  return rows.map(revenueOf);
}

const revenueOf = (row: { currency: string; amount: string | number }): Revenue => ({
  currency: row.currency === 'EUR' ? 'EUR' : 'PLN',
  amount: Number(row.amount),
});

/**
 * What each of these buyers paid the platform, less refunds and lost disputes, per currency (mockup Students "Wydał(a)", ADR 0038);
 * buyers who never paid are left out.
 */
export async function spentByBuyers(
  { em }: TenantContext,
  userIds: readonly string[],
): Promise<Map<string, Revenue[]>> {
  if (userIds.length === 0) return new Map();
  const rows = await em
    .createQueryBuilder(PaymentCharge, 'charge')
    .join('charge.order', 'o')
    .select(['o.buyerUserId as buyer', 'o.currency', raw(NET)])
    .where({ 'o.buyerUserId': { $in: [...userIds] } })
    .groupBy(['o.buyerUserId', 'o.currency'])
    .orderBy({ 'o.currency': 'asc' })
    .execute<{ buyer: string; currency: string; amount: string | number }[]>();
  return new Map(
    [...Map.groupBy(rows, (row) => row.buyer)].map(([buyer, own]) => [buyer, own.map(revenueOf)]),
  );
}

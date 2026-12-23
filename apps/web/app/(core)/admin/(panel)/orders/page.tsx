import { withTenant } from '@openeduro/db';
import { listOrders, revenueSince, type OrderList } from '@openeduro/payments';
import { ORDERS_PAGE_SIZE as PAGE_SIZE } from '@openeduro/payments/rules';
import type { TenantContext } from '@openeduro/platform';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { getAuth } from '../../../../../lib/auth';
import { pageCount } from '../../../../../lib/course-forms';
import { getOrm } from '../../../../../lib/db';
import { orderListParams, type OrderListState } from '../../../../../lib/order-forms';
import { platformTimeZone, requirePlatform } from '../../../../../lib/platform';
import { OrderList as OrderListScreen, type OrderRow } from './order-list';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.orders');
  return { title: t('title') };
}

const REVENUE_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The requested page of the list; a page past the end (an old link) shows the last one. */
async function listPage(
  context: TenantContext,
  state: OrderListState,
): Promise<OrderList & { page: number }> {
  const query = { tab: state.tab, query: state.query, pageSize: PAGE_SIZE };
  const first = await listOrders(context, { ...query, page: state.page });
  const last = pageCount(first.total, PAGE_SIZE);
  if (state.page <= last) return { ...first, page: state.page };
  return { ...(await listOrders(context, { ...query, page: last })), page: last };
}

/**
 * Mockup Orders (PLAN 3, ADR 0037), "Sprzedaż › Zamówienia": the platform's orders with the status tabs, search and
 * pages in the address, read on the server, and the last 30 days' revenue. Buyers' names, emails and payments: for
 * the platform's owners and admins only, like the buyers of a product.
 */
export default async function OrdersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { tenantId, profile } = await requirePlatform();
  if (!(await getAuth().canManageOrganization(await headers()))) notFound();
  const state = orderListParams(await searchParams);
  const list = await withTenant(await getOrm(), tenantId, async (em) => {
    const context = { em, tenantId };
    const found = await listPage(context, state);
    // Without a tab or a search the list itself tells whether the platform has orders (the empty state).
    const all =
      state.tab === 'all' && !state.query
        ? found
        : await listOrders(context, { page: 1, pageSize: 1 });
    const revenue = await revenueSince(context, new Date(Date.now() - REVENUE_DAYS * DAY_MS));
    return { ...found, orderTotal: all.total, revenue };
  });
  const rows: OrderRow[] = list.orders.map((order) => ({
    id: order.id,
    number: order.number,
    buyer: { name: order.buyer.name, email: order.buyer.email },
    items: order.items.map((item) => item.title),
    total: order.total,
    refunded: order.refunded,
    currency: order.currency,
    method: order.method,
    status: order.status,
    date: (order.paidAt ?? order.createdAt).toISOString(),
  }));
  return (
    <OrderListScreen
      rows={rows}
      total={list.total}
      orderTotal={list.orderTotal}
      state={{ ...state, page: list.page }}
      revenue={list.revenue}
      currency={profile.currency ?? 'PLN'}
      timeZone={platformTimeZone(profile)}
      pageSize={PAGE_SIZE}
    />
  );
}

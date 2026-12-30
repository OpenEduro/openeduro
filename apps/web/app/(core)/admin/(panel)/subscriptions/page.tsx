import { withTenant } from '@openeduro/db';
import { listPlans, planSummary } from '@openeduro/payments';
import { ORDERS_PAGE_SIZE as PAGE_SIZE } from '@openeduro/payments/rules';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { getAuth } from '../../../../../lib/auth';
import { pageCount } from '../../../../../lib/course-forms';
import { getOrm } from '../../../../../lib/db';
import { planListParams } from '../../../../../lib/plan-forms';
import { platformTimeZone, requirePlatform } from '../../../../../lib/platform';
import { PlanList, type PlanRow } from './plan-list';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.installments');
  return { title: t('title') };
}

/**
 * Mockup Subscriptions as "Sprzedaż › Raty" (ADR 0039): the platform's installment plans with their tabs, search and
 * pages in the address. For owners and admins only, like the orders.
 */
export default async function InstallmentsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { tenantId, profile } = await requirePlatform();
  if (!(await getAuth().canManageOrganization(await headers()))) notFound();
  const state = planListParams(await searchParams);
  const { found, page, summary } = await withTenant(await getOrm(), tenantId, async (em) => {
    const context = { em, tenantId };
    const query = { tab: state.tab, query: state.query, pageSize: PAGE_SIZE };
    const asked = await listPlans(context, { ...query, page: state.page });
    // A page past the end (an old link) shows the last one.
    const last = pageCount(asked.total, PAGE_SIZE);
    const past = state.page > last;
    return {
      found: past ? await listPlans(context, { ...query, page: last }) : asked,
      page: past ? last : state.page,
      summary: await planSummary(context),
    };
  });
  const rows: PlanRow[] = found.plans.map(({ order, state: planState, ...plan }) => ({
    orderId: order.id,
    number: order.number,
    buyer: order.buyer,
    items: order.items.map((item) => item.title),
    monthly: plan.monthly,
    currency: order.currency,
    paid: order.paidInstallments,
    count: order.installments,
    nextAt: plan.nextAt?.toISOString() ?? null,
    state: planState,
    cancelable: plan.cancelable,
  }));
  return (
    <PlanList
      rows={rows}
      total={found.total}
      summary={summary}
      state={{ ...state, page }}
      timeZone={platformTimeZone(profile)}
      pageSize={PAGE_SIZE}
    />
  );
}

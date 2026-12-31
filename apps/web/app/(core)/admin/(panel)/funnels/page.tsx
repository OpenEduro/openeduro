import { withTenant } from '@openeduro/db';
import { listFunnels } from '@openeduro/funnels';
import { usageGate, type TenantContext } from '@openeduro/platform';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { listLimit, pageCount, searchTerm } from '../../../../../lib/course-forms';
import { getOrm, registry } from '../../../../../lib/db';
import { FUNNEL_LIST_PAGE_SIZE } from '../../../../../lib/funnel-forms';
import { requirePlatform } from '../../../../../lib/platform';
import { FunnelList } from './funnel-list';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.funnels');
  return { title: t('title') };
}

function single(value: string | string[] | undefined): string {
  return typeof value === 'string' ? value : '';
}

/**
 * Whether one more funnel can be created, for the list's limit notice. Read-only, in its own transaction: a hosted
 * edition's failing limit provider leaves the list without a notice, never without the list (CLAUDE.md invariant 9).
 */
async function creationLimit(tenantId: string) {
  try {
    return listLimit(
      await withTenant(await getOrm(), tenantId, (em) =>
        usageGate(registry).canCreate({ em, tenantId }, 'funnel'),
      ),
    );
  } catch (error) {
    console.error(
      'Reading the funnel limit failed:',
      error instanceof Error ? error.name : 'unknown',
    );
    return null;
  }
}

/** The requested page of the list; a page past the end (an old link) shows the last one. */
async function listPage(context: TenantContext, query: string, requested: number) {
  const pageSize = FUNNEL_LIST_PAGE_SIZE;
  const first = await listFunnels(context, { query, page: requested, pageSize });
  const last = pageCount(first.total, pageSize);
  if (requested <= last) return { ...first, page: requested };
  return { ...(await listFunnels(context, { query, page: last, pageSize })), page: last };
}

/** Mockup `FunnelsList` (PLAN 4b, ADR 0050): the platform's funnels with search, read on the server. */
export default async function FunnelsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { tenantId } = await requirePlatform();
  const params = await searchParams;
  const query = searchTerm(single(params.q));
  const requested = Number.parseInt(single(params.page), 10);
  const list = await withTenant(await getOrm(), tenantId, async (em) => {
    const context = { em, tenantId };
    const found = await listPage(
      context,
      query,
      Number.isSafeInteger(requested) && requested > 1 ? requested : 1,
    );
    // Without a search the list itself tells whether the platform has funnels (the empty state).
    const all = query ? await listFunnels(context, { page: 1, pageSize: 1 }) : found;
    return { ...found, funnelTotal: all.total };
  });
  return (
    <FunnelList
      funnels={list.funnels.map(({ id, name, status, steps, people, publishedAt }) => ({
        id,
        name,
        status,
        steps,
        people,
        publishedAt: publishedAt?.toISOString() ?? null,
      }))}
      total={list.total}
      funnelTotal={list.funnelTotal}
      page={list.page}
      query={query}
      limit={await creationLimit(tenantId)}
    />
  );
}

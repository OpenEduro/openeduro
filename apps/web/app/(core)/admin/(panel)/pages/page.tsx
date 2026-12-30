import { withTenant } from '@openeduro/db';
import { getPageTheme, listPages } from '@openeduro/pages';
import { usageGate, type TenantContext } from '@openeduro/platform';
import { installedThemes } from '@openeduro/theme-sdk/installed';
import { themeColors } from '@openeduro/theme-sdk/theme-css';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { listLimit, pageCount, searchTerm } from '../../../../../lib/course-forms';
import { getOrm, registry } from '../../../../../lib/db';
import { PAGE_LIST_PAGE_SIZE } from '../../../../../lib/page-forms';
import { requirePlatform } from '../../../../../lib/platform';
import { PageList } from './page-list';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.pages');
  return { title: t('title') };
}

function single(value: string | string[] | undefined): string {
  return typeof value === 'string' ? value : '';
}

/**
 * Whether one more page can be created, for the list's limit notice. Read-only, in its own transaction: a hosted
 * edition's failing limit provider leaves the list without a notice, never without the list (CLAUDE.md invariant 9).
 */
async function creationLimit(tenantId: string) {
  try {
    return listLimit(
      await withTenant(await getOrm(), tenantId, (em) =>
        usageGate(registry).canCreate({ em, tenantId }, 'page'),
      ),
    );
  } catch (error) {
    console.error(
      'Reading the page limit failed:',
      error instanceof Error ? error.name : 'unknown',
    );
    return null;
  }
}

/** The requested page of the list; a page past the end (an old link) shows the last one. */
async function listPage(context: TenantContext, query: string, requested: number) {
  const pageSize = PAGE_LIST_PAGE_SIZE;
  const first = await listPages(context, { query, page: requested, pageSize });
  const last = pageCount(first.total, pageSize);
  if (requested <= last) return { ...first, page: requested };
  return { ...(await listPages(context, { query, page: last, pageSize })), page: last };
}

/**
 * Mockup `PagesList` (PLAN 4): the platform's pages with search and pages of the list, read on the server. A new page
 * starts from a template in a dialog and opens in the builder.
 */
export default async function PagesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { tenantId, profile } = await requirePlatform();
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
    // Without a search the list itself tells whether the platform has pages (the empty state).
    const all = query ? await listPages(context, { page: 1, pageSize: 1 }) : found;
    return { ...found, pageTotal: all.total, theme: await getPageTheme(context) };
  });
  return (
    <PageList
      pages={list.pages.map((page) => ({
        id: page.id,
        name: page.name,
        path: page.path,
        status: page.status,
      }))}
      total={list.total}
      pageTotal={list.pageTotal}
      page={list.page}
      query={query}
      theme={list.theme}
      themes={installedThemes.map((theme) => {
        const { primary, background, surface, textPrimary } = themeColors(
          theme,
          profile.brandColor,
        );
        return {
          id: theme.id,
          name: theme.name,
          swatches: [primary, background, surface, textPrimary],
        };
      })}
      limit={await creationLimit(tenantId)}
    />
  );
}

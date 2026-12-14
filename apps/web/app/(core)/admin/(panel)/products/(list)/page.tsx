import { catalogList, type CatalogListOptions } from '@openeduro/app';
import { withTenant } from '@openeduro/db';
import { usageGate } from '@openeduro/platform';
import { listCatalogViews } from '@openeduro/products';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { listLimit } from '../../../../../../lib/course-forms';
import { getOrm, registry } from '../../../../../../lib/db';
import { platformTimeZone, requirePlatform } from '../../../../../../lib/platform';
import {
  PRODUCT_LIST_PAGE_SIZE,
  activeFilterCount,
  catalogFilter,
  productListParams,
} from '../../../../../../lib/product-list';
import { platformOrigin } from '../../courses/platform-host';
import { ProductList, type ProductListRow, type ProductLimits } from './product-list';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.products.list');
  return { title: t('title') };
}

/**
 * Whether one more course and one more product can be created, for the list's limit notice. Read-only, in its own
 * transaction: a hosted edition's failing limit provider leaves the list without a notice, never without the list
 * (CLAUDE.md invariant 9).
 */
async function creationLimits(tenantId: string): Promise<ProductLimits> {
  try {
    return await withTenant(await getOrm(), tenantId, async (em) => {
      const gate = usageGate(registry);
      return {
        course: listLimit(await gate.canCreate({ em, tenantId }, 'course')),
        product: listLimit(await gate.canCreate({ em, tenantId }, 'product')),
      };
    });
  } catch (error) {
    console.error(
      'Reading the product limits failed:',
      error instanceof Error ? error.name : 'unknown',
    );
    return { course: null, product: null };
  }
}

/**
 * The panel "Produkty" (PLAN 3, D4; mockups ProductList and CourseList): the platform's courses and products in one
 * list, with the type tabs, search, sorting by any column and pages in the address, read on the server.
 */
export default async function ProductsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { tenantId, profile, session } = await requirePlatform();
  const state = productListParams(await searchParams);
  const options: CatalogListOptions = {
    ...catalogFilter(state),
    page: state.page,
    pageSize: PRODUCT_LIST_PAGE_SIZE,
  };
  const narrowed = state.query !== '' || activeFilterCount(state) > 0;
  const list = await withTenant(await getOrm(), tenantId, async (em) => {
    const context = { em, tenantId };
    const found = await catalogList(context, options);
    // Whether the type has anything outside the archive at all (the empty state), whatever the search and filters.
    const whole: CatalogListOptions = {
      type: state.type,
      sort: state.sort,
      dir: state.dir,
      page: 1,
      pageSize: 1,
    };
    const typeTotal = narrowed ? (await catalogList(context, whole)).total : found.total;
    const views = await listCatalogViews(context, session.user.id);
    return { ...found, typeTotal, views };
  });
  const rows: ProductListRow[] = list.rows.map((row) => ({
    ...row,
    createdAt: row.createdAt.toISOString(),
  }));
  return (
    <ProductList
      rows={rows}
      total={list.total}
      typeTotal={list.typeTotal}
      counts={list.counts}
      state={{ ...state, page: list.page }}
      limits={await creationLimits(tenantId)}
      timeZone={platformTimeZone(profile)}
      origin={await platformOrigin(tenantId)}
      mediaBase={`/media/${tenantId}`}
      views={list.views.map(({ id, name, query }) => ({ id, name, query }))}
    />
  );
}

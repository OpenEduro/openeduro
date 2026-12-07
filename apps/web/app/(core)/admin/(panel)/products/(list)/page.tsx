import { catalogList, type CatalogListOptions } from '@openeduro/app';
import { withTenant } from '@openeduro/db';
import { usageGate } from '@openeduro/platform';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { listLimit } from '../../../../../../lib/course-forms';
import { getOrm, registry } from '../../../../../../lib/db';
import { platformTimeZone, requirePlatform } from '../../../../../../lib/platform';
import { PRODUCT_LIST_PAGE_SIZE, productListParams } from '../../../../../../lib/product-list';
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
  const { tenantId, profile } = await requirePlatform();
  const state = productListParams(await searchParams);
  const options: CatalogListOptions = {
    type: state.type,
    sort: state.sort,
    dir: state.dir,
    page: state.page,
    pageSize: PRODUCT_LIST_PAGE_SIZE,
  };
  const list = await withTenant(await getOrm(), tenantId, async (em) => {
    const context = { em, tenantId };
    const found = await catalogList(context, { ...options, query: state.query });
    // Without a search the list itself tells whether the type has anything (the empty state).
    const typeTotal = state.query
      ? (await catalogList(context, { ...options, page: 1, pageSize: 1 })).total
      : found.total;
    return { ...found, typeTotal };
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
    />
  );
}

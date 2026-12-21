import { catalogRows, catalogStatus } from '@openeduro/app';
import { withTenant } from '@openeduro/db';
import { getTranslations } from 'next-intl/server';
import { getOrm } from '../../../../../../lib/db';
import { managedPlatform, platformProfile, platformTimeZone } from '../../../../../../lib/platform';
import {
  catalogFilter,
  productListParams,
  productTypeLabel,
} from '../../../../../../lib/product-list';
import { catalogCsv, onlySelected } from '../../../../../../lib/product-list-actions';

/**
 * "Eksport CSV" of the products list (ADR 0035): every row the list's filters and search show (all pages), sorted as
 * it is, for owners and admins; with `only`, just the rows selected in the bulk bar. The rows are read in one go: a platform's catalog is hundreds of items at most.
 */
export async function GET(request: Request): Promise<Response> {
  const tenantId = await managedPlatform();
  if (!tenantId) return new Response(null, { status: 403 });
  const params = new URL(request.url).searchParams;
  const state = productListParams(Object.fromEntries(params));
  const all = await withTenant(await getOrm(), tenantId, (em) =>
    catalogRows({ em, tenantId }, catalogFilter(state)),
  );
  const rows = onlySelected(all, params.get('only') ?? undefined);
  const t = await getTranslations('web.products.list');
  const timeZone = platformTimeZone(await platformProfile(tenantId));
  const header = [
    'name',
    'type',
    'status',
    'price',
    'currency',
    'sales',
    'forSale',
    'slug',
    'created',
  ];
  const csv = catalogCsv(
    rows,
    {
      header: header.map((key) => t(`csv.${key}`)),
      type: (row) => t(`typeLabels.${productTypeLabel(row)}`),
      status: (row) => t(`statuses.${catalogStatus(row)}`),
      yes: t('csv.yes'),
      no: t('csv.no'),
    },
    timeZone,
  );
  return new Response(csv, {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': 'attachment; filename="produkty.csv"',
      'cache-control': 'no-store',
    },
  });
}

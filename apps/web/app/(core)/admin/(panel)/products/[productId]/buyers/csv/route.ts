import { withTenant } from '@openeduro/db';
import { getProduct } from '@openeduro/products';
import { getTranslations } from 'next-intl/server';
import { getOrm } from '../../../../../../../../lib/db';
import {
  managedPlatform,
  platformProfile,
  platformTimeZone,
} from '../../../../../../../../lib/platform';
import { buyersCsv } from '../../../../../../../../lib/product-buyers';
import { loadBuyers } from '../load';

/** Product addresses are [a-z0-9-]; filtering keeps the file name safe whatever is stored. */
const safeName = (text: string) => text.replace(/[^a-z0-9-]/g, '');

/** "Eksport CSV" of mockup ProductBuyers: every buyer of the product, for owners and admins. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ productId: string }> },
): Promise<Response> {
  const tenantId = await managedPlatform();
  if (!tenantId) return new Response(null, { status: 403 });
  const product = await withTenant(await getOrm(), tenantId, async (em) =>
    getProduct({ em, tenantId }, (await params).productId),
  );
  if (!product) return new Response(null, { status: 404 });
  const t = await getTranslations('web.buyers');
  const header = ['name', 'email', 'source', 'since', 'until', 'amount', 'currency'];
  const csv = buyersCsv(
    await loadBuyers(tenantId, product.id),
    {
      header: header.map((key) => t(`csv.${key}`)),
      source: (source) => t(`sources.${source}`),
      lifetime: t('lifetime'),
    },
    platformTimeZone(await platformProfile(tenantId)),
  );
  return new Response(csv, {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="kupujacy-${safeName(product.slug)}.csv"`,
      'cache-control': 'no-store',
    },
  });
}

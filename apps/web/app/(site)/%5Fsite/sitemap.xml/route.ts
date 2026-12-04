import { withTenant } from '@openeduro/db';
import { listPublishedPages } from '@openeduro/pages';
import { getOrm } from '../../../../lib/db';
import { sitemapXml } from '../../../../lib/page-seo';
import { currentSite } from '../../../../lib/site';

// Per request: the platform is the request's address.
export const dynamic = 'force-dynamic';

/** The platform's sitemap (PLAN 4): its published pages that search engines may index. */
export async function GET(): Promise<Response> {
  const site = await currentSite();
  if (!site) return new Response(null, { status: 404 });
  const pages = await withTenant(await getOrm(), site.tenantId, (em) =>
    listPublishedPages({ em, tenantId: site.tenantId }),
  );
  return new Response(sitemapXml(site.origin, pages), {
    headers: { 'Content-Type': 'application/xml; charset=utf-8' },
  });
}

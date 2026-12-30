import { sitemapPages } from '@openeduro/app';
import { withTenant } from '@openeduro/db';
import { getOrm } from '../../../../lib/db';
import { sitemapXml } from '../../../../lib/page-seo';
import { currentSite } from '../../../../lib/site';

// Per request: the platform is the request's address.
export const dynamic = 'force-dynamic';

/** The platform's sitemap: its published pages (PLAN 4), and the catalogue with what it sells (ADR 0041). */
export async function GET(): Promise<Response> {
  const site = await currentSite();
  if (!site) return new Response(null, { status: 404 });
  const pages = await withTenant(await getOrm(), site.tenantId, (em) =>
    sitemapPages({ em, tenantId: site.tenantId }),
  );
  return new Response(sitemapXml(site.origin, pages), {
    headers: { 'Content-Type': 'application/xml; charset=utf-8' },
  });
}

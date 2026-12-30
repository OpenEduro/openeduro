import { storefrontPaths } from '@openeduro/app';
import { withTenant } from '@openeduro/db';
import { listPublishedPages } from '@openeduro/pages';
import { getOrm } from '../../../../lib/db';
import { sitemapXml } from '../../../../lib/page-seo';
import { currentSite } from '../../../../lib/site';
import { STORE_PATH } from '../../../../lib/store-seo';

// Per request: the platform is the request's address.
export const dynamic = 'force-dynamic';

/** The platform's sitemap: its published pages (PLAN 4), and the catalogue with what it sells (ADR 0041). */
export async function GET(): Promise<Response> {
  const site = await currentSite();
  if (!site) return new Response(null, { status: 404 });
  const pages = await withTenant(await getOrm(), site.tenantId, async (em) => {
    const context = { em, tenantId: site.tenantId };
    const published = await listPublishedPages(context);
    const items = await storefrontPaths(context);
    const store = items.length > 0 ? [STORE_PATH, ...items] : [];
    return [...published, ...store.map((path) => ({ path, publishedAt: null, noindex: false }))];
  });
  return new Response(sitemapXml(site.origin, pages), {
    headers: { 'Content-Type': 'application/xml; charset=utf-8' },
  });
}

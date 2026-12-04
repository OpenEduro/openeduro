import { robotsTxt } from '../../../../lib/page-seo';
import { currentSite } from '../../../../lib/site';

// Per request: the platform is the request's address.
export const dynamic = 'force-dynamic';

/** The platform's robots rules (PLAN 4): everything but the panel and the API, and its sitemap. */
export async function GET(): Promise<Response> {
  const site = await currentSite();
  if (!site) return new Response(null, { status: 404 });
  return new Response(robotsTxt(site.origin), {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}

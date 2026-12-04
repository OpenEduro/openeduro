import { NextResponse, type NextRequest } from 'next/server';
import { platformDomain } from './lib/platform-domain';
import { REQUEST_PATH_HEADER } from './lib/request-path';
import { siteRewrite, type SiteHosts } from './lib/site-routing';

/** Which hosts serve the platforms' pages, from the environment (ADR 0027, 0028). */
function siteHosts(): SiteHosts {
  let appHost = '';
  try {
    appHost = process.env.BETTER_AUTH_URL ? new URL(process.env.BETTER_AUTH_URL).host : '';
  } catch {
    // Without the app's address, only platform addresses (if any) serve pages.
  }
  return { platformDomain: process.env.PLATFORM_DOMAIN?.trim() ? platformDomain() : null, appHost };
}

/**
 * - A platform's address (`<address>.<PLATFORM_DOMAIN>`, or the app's own address when platforms have none) serves
 *   the pages built with the builder: its paths, except the app's own, are rewritten to the internal `_site` segment
 *   (PLAN 4, ADR 0027).
 * - The creator panel's layout gets the requested path, which it needs for the login redirect. The header is always
 *   overwritten, so a client cannot choose it; the session itself is checked in the layout (ADR 0012).
 */
export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const rewritten = siteRewrite(request.headers.get('host') ?? '', pathname, siteHosts());
  if (rewritten) return NextResponse.rewrite(new URL(`${rewritten}${search}`, request.url));
  if (!pathname.startsWith('/admin')) return NextResponse.next();
  const headers = new Headers(request.headers);
  headers.set(REQUEST_PATH_HEADER, `${pathname}${search}`);
  return NextResponse.next({ request: { headers } });
}

// Every request but Next.js's own assets: any path of a platform's address may be one of its pages.
export const config = { matcher: '/((?!_next/static|_next/image).*)' };

import { RESERVED_PATH_SEGMENTS } from '@openeduro/pages/rules';

/**
 * Where the pages built with the builder are served on a platform's address (PLAN 4, ADR 0027): the proxy rewrites
 * the platform's address to this internal segment (`app/(site)/%5Fsite`), except for the app's own paths (the
 * student area, sign-in, the API, page images) and files. The segment is never served when asked for directly.
 */
export const SITE_SEGMENT = '_site';

/** Files of the platform's address served as its pages' rules; any other path with a dot is a file of the app. */
const SITE_FILES = new Set(['robots.txt', 'sitemap.xml']);

/** A single label, as a platform's address is (ADR 0014). */
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * Which hosts serve a platform's pages: `<address>.<platformDomain>` when platforms have addresses of their own
 * (PLATFORM_DOMAIN), otherwise the app's own host, which then serves the installation's only platform (ADR 0028).
 */
export interface SiteHosts {
  platformDomain: string | null;
  appHost: string;
}

/** The path's first segment as the router reads it (decoded), or null when it cannot be decoded. */
function firstSegment(pathname: string): string | null {
  try {
    return decodeURIComponent(pathname.split('/')[1] ?? '');
  } catch {
    return null;
  }
}

function servesSite(host: string, { platformDomain, appHost }: SiteHosts): boolean {
  const lowered = host.toLowerCase();
  if (platformDomain === null) return lowered === appHost.toLowerCase();
  const suffix = `.${platformDomain.toLowerCase()}`;
  return lowered.endsWith(suffix) && LABEL.test(lowered.slice(0, -suffix.length));
}

/** The rewritten path for a request, `/404` for the internal segment asked for directly, or null to leave it. */
export function siteRewrite(host: string, pathname: string, hosts: SiteHosts): string | null {
  const first = firstSegment(pathname);
  if (first === null) return null;
  if (first.toLowerCase() === SITE_SEGMENT) return '/404';
  if (!servesSite(host, hosts)) return null;
  if (first === '_next' || RESERVED_PATH_SEGMENTS.has(first)) return null;
  if (first.includes('.') && !SITE_FILES.has(first)) return null;
  return pathname === '/' ? `/${SITE_SEGMENT}` : `/${SITE_SEGMENT}${pathname}`;
}

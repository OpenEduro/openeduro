import { RESERVED_PATH_SEGMENTS } from '@openeduro/pages/rules';

/**
 * Where the pages built with the builder are served on a platform's address (PLAN 4, ADR 0027): the proxy rewrites
 * `<address>.<PLATFORM_DOMAIN>/<path>` to this internal segment (`app/(site)/%5Fsite`), except for the app's own paths
 * (the student area, sign-in, the API, page images) and files. The segment is never served when asked for directly.
 */
export const SITE_SEGMENT = '_site';

/** Files of the platform's address served as its pages' rules; any other path with a dot is a file of the app. */
const SITE_FILES = new Set(['robots.txt', 'sitemap.xml']);

/** A single label, as a platform's address is (ADR 0014). */
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** The rewritten path for a request, `/404` for the internal segment asked for directly, or null to leave it. */
export function siteRewrite(host: string, pathname: string, domain: string): string | null {
  const first = pathname.split('/')[1] ?? '';
  if (first === SITE_SEGMENT) return '/404';
  const lowered = host.toLowerCase();
  const suffix = `.${domain.toLowerCase()}`;
  if (!lowered.endsWith(suffix) || !LABEL.test(lowered.slice(0, -suffix.length))) return null;
  if (first === '_next' || RESERVED_PATH_SEGMENTS.has(first)) return null;
  if (first.includes('.') && !SITE_FILES.has(first)) return null;
  return pathname === '/' ? `/${SITE_SEGMENT}` : `/${SITE_SEGMENT}${pathname}`;
}

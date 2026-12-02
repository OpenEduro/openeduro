/** Set by `proxy.ts` on creator panel requests: server layouts cannot read the URL themselves. */
export const REQUEST_PATH_HEADER = 'x-openeduro-path';

const PANEL = '/admin';

/** The login page, set to bring the user back to `path` in the panel afterwards (only panel paths, ADR 0012). */
export function loginUrl(path: string | null): string {
  const inPanel =
    path !== null &&
    (path === PANEL || path.startsWith(`${PANEL}/`) || path.startsWith(`${PANEL}?`));
  return `/login?callbackURL=${encodeURIComponent(inPanel ? path : PANEL)}`;
}

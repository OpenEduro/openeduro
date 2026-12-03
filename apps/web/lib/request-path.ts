/** Set by `proxy.ts` on creator panel requests: server layouts cannot read the URL themselves. */
export const REQUEST_PATH_HEADER = 'x-openeduro-path';

/** The creator panel's dashboard; every panel page lives under it (ADR 0012). */
export const PANEL = '/admin';

export function isPanelPath(path: string): boolean {
  return path === PANEL || path.startsWith(`${PANEL}/`) || path.startsWith(`${PANEL}?`);
}

/** The login page, set to bring the user back to `path` in the panel afterwards (only panel paths, ADR 0012). */
export function loginUrl(path: string | null): string {
  return `/login?callbackURL=${encodeURIComponent(path !== null && isPanelPath(path) ? path : PANEL)}`;
}

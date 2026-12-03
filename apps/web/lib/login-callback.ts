import { isSafeRedirect } from '@openeduro/auth';
import { isPanelPath, PANEL } from './request-path';

// The value is a path, so the origin only has to be fixed: isSafeRedirect then refuses anything that would leave it,
// including characters browsers rewrite (tabs, backslashes).
const SAME_ORIGIN = new URL('http://openeduro.invalid');

/**
 * Where the login page sends the user afterwards: the `callbackURL` it was given if it is a panel path once resolved
 * the way the browser will resolve it (so `/admin/../x` does not count), otherwise the dashboard. The page checks
 * again because anyone can link to `/login?callbackURL=…` (ADR 0012).
 */
export function loginCallback(value: string | string[] | undefined): string {
  if (typeof value !== 'string' || !isSafeRedirect(value, SAME_ORIGIN)) return PANEL;
  const resolved = new URL(value, SAME_ORIGIN);
  const path = `${resolved.pathname}${resolved.search}`;
  return isPanelPath(path) ? path : PANEL;
}

/** Browsers keep at most this much alive after the page is gone. */
const KEEPALIVE_MAX_BYTES = 64 * 1024;

/**
 * Sends what must outlive the page to a route handler under `/learn/api`: the browser delivers a beacon after the page
 * is gone, where a server action's request would be cancelled. An action would fail also when only the page changed
 * within the app: it is posted to the page that is open by then, and Next.js passes it on without the visitor's
 * address, so the platform is not found.
 */
export function sendOnLeave(path: string, body: string): void {
  if (navigator.sendBeacon?.(path, body)) return;
  const keepalive = new Blob([body]).size < KEEPALIVE_MAX_BYTES;
  void fetch(path, { method: 'POST', body, keepalive }).catch(() => undefined);
}

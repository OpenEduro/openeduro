/** At most this many free claims from one address of the internet per window (D7, ADR 0032). */
const CLAIMS_PER_WINDOW = 10;
const WINDOW_MS = 60 * 60 * 1000;
/** At most this many addresses remembered: the oldest go first. */
const CLIENTS_MAX = 10_000;

// Per process: an installation running several web processes allows each this many.
const store = globalThis as typeof globalThis & { openeduroClaims?: Map<string, number[]> };

/**
 * The client of a request as the proxy in front of the app saw it: the last address of `X-Forwarded-For`, the one
 * that proxy added (a client can write any addresses before it). Without the header, all clients share one.
 */
export function clientOf(forwardedFor: string | null): string {
  const hops = (forwardedFor ?? '')
    .split(',')
    .map((hop) => hop.trim())
    .filter(Boolean);
  return hops.at(-1) ?? 'unknown';
}

/** Whether one more claim from this client may go now; records it when it may. */
export function takeClaim(client: string, now: number = Date.now()): boolean {
  const claims = (store.openeduroClaims ??= new Map<string, number[]>());
  for (const [key, times] of claims) {
    if (times.every((at) => at <= now - WINDOW_MS)) claims.delete(key);
  }
  const recent = (claims.get(client) ?? []).filter((at) => at > now - WINDOW_MS);
  if (recent.length >= CLAIMS_PER_WINDOW) return false;
  if (!claims.has(client) && claims.size >= CLIENTS_MAX) {
    const [oldest] = claims.keys();
    if (oldest !== undefined) claims.delete(oldest);
  }
  claims.delete(client);
  claims.set(client, [...recent, now]);
  return true;
}

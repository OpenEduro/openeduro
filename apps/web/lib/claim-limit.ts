/** At most this many free claims from one address of the internet per window (D7, ADR 0032). */
const CLAIMS_PER_WINDOW = 10;
const WINDOW_MS = 60 * 60 * 1000;

// Per process: an installation running several web processes allows each this many.
const store = globalThis as typeof globalThis & { openeduroClaims?: Map<string, number[]> };

/** Whether one more claim from this client may go now; records it when it may. */
export function takeClaim(client: string, now: number = Date.now()): boolean {
  const claims = (store.openeduroClaims ??= new Map<string, number[]>());
  const recent = (claims.get(client) ?? []).filter((at) => at > now - WINDOW_MS);
  if (recent.length >= CLAIMS_PER_WINDOW) {
    claims.set(client, recent);
    return false;
  }
  claims.set(client, [...recent, now]);
  return true;
}

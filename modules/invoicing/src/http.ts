import type { z } from 'zod';
import { ProviderError } from './provider';

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/** How long a service may take to answer one request. */
const TIMEOUT_MS = 15_000;

/** Codes of a connection that failed before the request was sent: nothing reached the service. */
const NOT_SENT = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
  'CERT_HAS_EXPIRED',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'ERR_TLS_CERT_ALTNAME_INVALID',
]);

/** Whether fetch failed before sending: its TypeError's cause carries the socket's code. */
function notSent(error: unknown): boolean {
  const cause: unknown = error instanceof Error ? error.cause : undefined;
  const code: unknown =
    typeof cause === 'object' && cause !== null && 'code' in cause ? cause.code : undefined;
  return typeof code === 'string' && NOT_SENT.has(code);
}

/** A request that creates or changes something; a read (GET) never does, so it is never in doubt. */
const writes = (method: string) => method.toUpperCase() !== 'GET';

/**
 * One request to an invoicing service. Redirects are not followed (a redirect would carry the keys elsewhere); no
 * answer or a timeout is `unreachable`, ambiguous for a write unless the request never left (ProviderError). Nothing
 * of the request or the answer is logged: they hold keys and personal data (invariant 11).
 */
export async function send(
  fetch: Fetch,
  url: string,
  {
    method = 'GET',
    headers = {},
    body,
  }: { method?: string; headers?: Record<string, string>; body?: unknown },
): Promise<Response> {
  try {
    return await fetch(url, {
      method,
      redirect: 'manual',
      headers: {
        accept: 'application/json',
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    throw new ProviderError('unreachable', 'no answer', {
      ambiguous: writes(method) && !notSent(error),
    });
  }
}

/** Failures of the service that may come after it handled the request (a gateway's timeout, an error on the way out). */
const MAYBE_HANDLED = new Set([500, 502, 504]);

/**
 * A refusal by HTTP status: keys refused, the service busy or failing (retried), or the request refused. A write
 * answered 500, 502 or 504 may have been handled: ambiguous.
 */
export function statusError(status: number, method = 'GET'): ProviderError {
  if (status === 401 || status === 403) {
    return new ProviderError('invalid-credentials', `HTTP ${status}`);
  }
  if (status === 408 || status === 429 || status >= 500) {
    return new ProviderError('unreachable', `HTTP ${status}`, {
      ambiguous: writes(method) && MAYBE_HANDLED.has(status),
    });
  }
  return new ProviderError('rejected', `HTTP ${status}`);
}

/** The answer's JSON, or null when it has none. */
export async function bodyOf(response: Response): Promise<unknown> {
  const text = await response.text().catch(() => '');
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

/** The answer checked against what the module reads of it; anything else is `rejected`, never trusted. */
export function parsed<T extends z.ZodType>(schema: T, body: unknown, what: string): z.output<T> {
  const result = schema.safeParse(body);
  if (!result.success) throw new ProviderError('rejected', `unexpected answer to ${what}`);
  return result.data;
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * A service's address replaced for the e2e stub only (e.g. `FAKTUROWNIA_API_URL`): it must be on this machine, so a
 * misconfigured setting can never send a creator's keys to another host (like `BUNNY_STREAM_API_URL`, ADR 0025).
 */
export function localOverride(
  env: Record<string, string | undefined>,
  name: string,
): string | null {
  const value = env[name];
  if (!value) return null;
  const url = URL.canParse(value) ? new URL(value) : null;
  if (!url || url.protocol !== 'http:' || !LOOPBACK.has(url.hostname)) {
    throw new Error(`${name} may only point at a local stub (http://localhost:<port>)`);
  }
  return url.origin;
}

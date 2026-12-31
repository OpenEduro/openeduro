import { setTimeout as sleep } from 'node:timers/promises';
import type { z } from 'zod';
import { ProviderError } from './provider';

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

const TIMEOUT_MS = 15_000;

export interface ClientOptions {
  fetch?: Fetch;
  /** An e2e stub's address (`localOverride`). */
  baseUrl?: string | null;
  /** The least time between two requests, to stay within the service's limit. */
  spacingMs?: number;
}

export interface Call {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: unknown;
}

/** Null in place of an answer: the service knows no such thing. */
export type Request = <T extends z.ZodType>(
  path: string,
  answer: T,
  call?: Call,
) => Promise<z.output<T> | null>;

function retryAfter(response: Response): number | null {
  const seconds = Number(response.headers.get('retry-after') ?? '');
  return Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : null;
}

/**
 * Requests to one service with one key, spaced to its limit. Redirects are not followed (one would carry the key
 * elsewhere). Nothing of a request or an answer is logged: they hold keys and personal data (invariant 11).
 */
export function createRequest({
  fetch,
  baseUrl,
  headers,
  spacingMs,
}: {
  fetch: Fetch;
  baseUrl: string;
  headers: Record<string, string>;
  spacingMs: number;
}): Request {
  let nextAt = 0;
  return async (path, answer, { method = 'GET', body } = {}) => {
    const wait = nextAt - Date.now();
    if (wait > 0) await sleep(wait);
    nextAt = Date.now() + spacingMs;
    let response: Response;
    let text: string;
    try {
      response = await fetch(`${baseUrl}${path}`, {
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
      text = await response.text();
    } catch {
      throw new ProviderError('unreachable', 'no answer');
    }
    const { status } = response;
    if (status === 401 || status === 403) {
      throw new ProviderError('invalid-credentials', `HTTP ${status}`);
    }
    if (status === 404) return null;
    if (status === 408 || status === 429 || status >= 500) {
      throw new ProviderError('unreachable', `HTTP ${status}`, retryAfter(response));
    }
    if (!response.ok) throw new ProviderError('rejected', `HTTP ${status}`);
    let read: unknown;
    try {
      read = text ? JSON.parse(text) : null;
    } catch {
      throw new ProviderError('rejected', 'not JSON');
    }
    const parsed = answer.safeParse(read);
    if (!parsed.success) throw new ProviderError('rejected', 'unexpected answer');
    return parsed.data;
  };
}

/** For calls whose object must be there: a 404 refuses the call. */
export function found<T>(answer: T | null): T {
  if (answer === null) throw new ProviderError('rejected', 'HTTP 404');
  return answer;
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/** A service's address replaced for the e2e stub only: on this machine, so a key never goes to another host. */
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

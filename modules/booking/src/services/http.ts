import { z } from 'zod';

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * - `unreachable`: no answer, or the service asks to come back later;
 * - `invalid-credentials`: the keys or the permission no longer work;
 * - `missing-scopes`: connected without a permission that meetings need;
 * - `api-disabled`: the installation's Google project has the Calendar API switched off;
 * - `rejected`: the service refused the request for another reason.
 */
export type ServiceErrorCode =
  'unreachable' | 'invalid-credentials' | 'missing-scopes' | 'api-disabled' | 'rejected';

/** A refusal of Google or Zoom. Never holds what was sent or answered: those have keys and personal data. */
export class ServiceError extends Error {
  readonly code: ServiceErrorCode;

  constructor(code: ServiceErrorCode, detail = '') {
    super(`Meeting service error: ${code}${detail ? ` (${detail})` : ''}`);
    this.name = 'ServiceError';
    this.code = code;
  }
}

const TIMEOUT_MS = 10_000;

export interface Call {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  headers?: Record<string, string>;
  json?: unknown;
  form?: Record<string, string>;
  timeoutMs?: number;
}

export interface Answer {
  status: number;
  body: unknown;
}

/**
 * One request. Redirects are not followed (one would carry the keys elsewhere). Throws `unreachable` when there is no
 * answer, or one that asks to come back later; every other answer is the caller's to read.
 */
export async function call(
  fetch: Fetch,
  url: string,
  { method = 'GET', headers, json, form, timeoutMs = TIMEOUT_MS }: Call = {},
): Promise<Answer> {
  let response: Response;
  let text: string;
  try {
    response = await fetch(url, {
      method,
      redirect: 'manual',
      headers: {
        accept: 'application/json',
        ...(json === undefined ? {} : { 'content-type': 'application/json' }),
        ...(form ? { 'content-type': 'application/x-www-form-urlencoded' } : {}),
        ...headers,
      },
      body: form ? new URLSearchParams(form).toString() : json && JSON.stringify(json),
      signal: AbortSignal.timeout(timeoutMs),
    } as RequestInit);
    text = await response.text();
  } catch {
    throw new ServiceError('unreachable', 'no answer');
  }
  const { status } = response;
  if (status === 408 || status === 429 || status >= 500) {
    throw new ServiceError('unreachable', `HTTP ${status}`);
  }
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    // An answer that should be JSON fails its schema.
  }
  return { status, body };
}

/** The answer's body, when the call succeeded and it is what the documentation says. */
export function read<T extends z.ZodType>(answer: Answer, schema: T): z.output<T> {
  if (answer.status < 200 || answer.status > 299) {
    throw new ServiceError('rejected', `HTTP ${answer.status}`);
  }
  const parsed = schema.safeParse(answer.body);
  if (!parsed.success) throw new ServiceError('rejected', 'unexpected answer');
  return parsed.data;
}

/** A link a client opens: nothing but https gets into an email or a page. */
export const HTTPS_LINK = z
  .string()
  .max(500)
  .refine((value) => URL.canParse(value) && new URL(value).protocol === 'https:');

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

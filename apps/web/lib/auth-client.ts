import type { AuthFailure } from './auth-forms';

/** Better Auth's answer: its body as received on success (callers check the fields they read), or the failure. */
export type AuthResult = { ok: true; data: unknown } | ({ ok: false } & AuthFailure);

function errorCode(body: unknown): string | undefined {
  const code = (body as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : undefined;
}

/**
 * Posts to Better Auth's HTTP API from the browser. The auth screens never call `auth.api` on the server: Better
 * Auth's rate limits and origin checks only apply to HTTP requests (ADR 0013). It never throws.
 */
export async function postAuth(path: string, body: Record<string, unknown>): Promise<AuthResult> {
  let response: Response;
  try {
    response = await fetch(`/api/auth${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    return { ok: false, status: 0 };
  }
  const data: unknown = await response.json().catch(() => null);
  if (response.ok) return { ok: true, data };
  const code = errorCode(data);
  const retryAfter = Number(response.headers.get('X-Retry-After'));
  return {
    ok: false,
    status: response.status,
    ...(code ? { code } : {}),
    ...(retryAfter > 0 ? { retryAfterSeconds: retryAfter } : {}),
  };
}

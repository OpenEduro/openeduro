import { randomUUID } from 'node:crypto';
import {
  createTestDatabase,
  testAppUrl,
  testDatabaseUrl,
  totpCode,
  totpSecretOf,
  withDatabase,
  type TestDatabase,
} from '@openeduro/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createAuth, migrateAuth, type Auth } from '../src/index';

// PLAN 1.7b, ADR 0016: signing in with Google asks for the second factor too. The OAuth round trip runs through the
// real handler; only Google's token endpoint is replaced, and it answers with an id token for the given person.

const BASE_URL = 'http://localhost:3000';
const PASSWORD = 'Correct horse 42';
const GOOGLE = { clientId: 'google-client-id', clientSecret: 'google-client-secret' };
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';

let db: TestDatabase;
let auth: Auth;
let ipCounter = 0;
/** The installation's sign-up rule (ADR 0047), which a test may close. */
let signUpOpen = true;

function call(path: string, body?: unknown, cookie?: string): Promise<Response> {
  ipCounter += 1;
  return auth.handler(
    new Request(`${BASE_URL}/api/auth${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        'content-type': 'application/json',
        origin: BASE_URL,
        'x-forwarded-for': `10.9.${(ipCounter >> 8) & 255}.${ipCounter & 255}`,
        ...(cookie ? { cookie } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
  );
}

/** The cookies a browser would send next: the response's, on top of the ones it already had. */
function nextCookies(response: Response, previous = ''): string {
  const jar = new Map(
    previous
      .split('; ')
      .filter(Boolean)
      .map((pair) => [pair.split('=')[0] ?? '', pair] as const),
  );
  for (const header of response.headers.getSetCookie()) {
    const pair = header.split(';')[0] ?? '';
    const name = pair.split('=')[0] ?? '';
    if (/max-age=0(;|$)/i.test(header) || pair.endsWith('=')) jar.delete(name);
    else jar.set(name, pair);
  }
  return [...jar.values()].join('; ');
}

const base64url = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

/**
 * Google's token endpoint answers with an id token for this person. Unsigned on purpose: the callback only decodes
 * the token it got from Google over TLS; only an id token sent by the browser would need a signature.
 */
function googleAnswersFor(person: { sub: string; email: string }): void {
  const realFetch = globalThis.fetch;
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    if (!url.startsWith(GOOGLE_TOKEN_ENDPOINT)) return realFetch(input, init);
    const now = Math.floor(Date.now() / 1000);
    const idToken = [
      base64url({ alg: 'RS256', kid: 'test' }),
      base64url({
        iss: 'https://accounts.google.com',
        aud: GOOGLE.clientId,
        sub: person.sub,
        email: person.email,
        email_verified: true,
        name: 'Anna Kowalska',
        iat: now,
        exp: now + 3600,
      }),
      'signature',
    ].join('.');
    return Response.json({
      access_token: 'google-access-token',
      id_token: idToken,
      token_type: 'Bearer',
      expires_in: 3600,
      scope: 'openid email profile',
    });
  });
}

/** Starts a Google sign-in (or linking) like the button does, then comes back from Google with a code. */
async function throughGoogle(
  start: { path: '/sign-in/social' | '/link-social'; callbackURL: string },
  person: { sub: string; email: string },
  cookie = '',
): Promise<{ response: Response; cookies: string }> {
  const started = await call(
    start.path,
    { provider: 'google', callbackURL: start.callbackURL },
    cookie,
  );
  expect(started.status).toBe(200);
  const { url } = (await started.json()) as { url: string };
  const state = new URL(url).searchParams.get('state') ?? '';
  const cookies = nextCookies(started, cookie);
  googleAnswersFor(person);
  const response = await call(
    `/callback/google?code=google-code&state=${encodeURIComponent(state)}`,
    undefined,
    cookies,
  );
  return { response, cookies: nextCookies(response, cookies) };
}

async function userId(email: string): Promise<string> {
  const found = await (await auth.$context).internalAdapter.findUserByEmail(email);
  if (!found) throw new Error(`no user ${email}`);
  return found.user.id;
}

/** A verified user with a password, signed in; optionally with 2FA on and Google already linked. */
async function creator({
  twoFactor,
  googleSub,
}: {
  twoFactor: boolean;
  googleSub?: string;
}): Promise<{ email: string; cookie: string; secret: string }> {
  const email = `google-${randomUUID()}@example.com`;
  await call('/sign-up/email', { name: 'Anna Kowalska', email, password: PASSWORD });
  const ctx = await auth.$context;
  const id = await userId(email);
  await ctx.internalAdapter.updateUser(id, { emailVerified: true });
  if (googleSub) {
    await ctx.internalAdapter.createAccount({
      userId: id,
      providerId: 'google',
      accountId: googleSub,
    });
  }
  const signIn = await call('/sign-in/email', { email, password: PASSWORD });
  const cookie = nextCookies(signIn);
  if (!twoFactor) return { email, cookie, secret: '' };
  const enable = await call('/two-factor/enable', { password: PASSWORD }, cookie);
  const secret = totpSecretOf(((await enable.json()) as { totpURI: string }).totpURI);
  const verified = await call('/two-factor/verify-totp', { code: totpCode(secret) }, cookie);
  expect(verified.status).toBe(200);
  return { email, cookie: nextCookies(verified, cookie), secret };
}

async function sessionEmail(cookie: string): Promise<string | null> {
  const body = (await (await call('/get-session', undefined, cookie)).json()) as {
    user: { email: string };
  } | null;
  return body?.user.email ?? null;
}

function location(response: Response): URL {
  return new URL(response.headers.get('location') ?? '', BASE_URL);
}

beforeAll(async () => {
  db = await createTestDatabase({ entities: [] });
  await migrateAuth({ adminUrl: withDatabase(testDatabaseUrl(), db.dbName) });
  auth = createAuth({
    databaseUrl: withDatabase(testAppUrl(), db.dbName),
    baseURL: BASE_URL,
    secret: 'test-secret-that-is-at-least-32-characters-long',
    email: { send: async () => undefined },
    google: GOOGLE,
    organizationPolicy: () => true,
    signUpPolicy: () => signUpOpen,
  });
});

afterEach(() => {
  signUpOpen = true;
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await auth?.close();
  await db?.drop();
});

describe('Google sign-in with two-step verification (ADR 0016)', () => {
  it('asks for the code instead of signing in, and the code then signs in', async () => {
    const sub = `google-${randomUUID()}`;
    const { email, secret } = await creator({ twoFactor: true, googleSub: sub });

    const { response, cookies } = await throughGoogle(
      { path: '/sign-in/social', callbackURL: '/admin' },
      { sub, email },
    );

    expect(response.status).toBe(302);
    expect(location(response).pathname).toBe('/login/two-factor');
    expect(location(response).searchParams.get('callbackURL')).toBe('/admin');
    expect(await sessionEmail(cookies)).toBeNull();

    const verified = await call('/two-factor/verify-totp', { code: totpCode(secret) }, cookies);
    expect(verified.status).toBe(200);
    expect(await sessionEmail(nextCookies(verified, cookies))).toBe(email);
  });

  it('keeps the attempt limit of the password sign-in', async () => {
    const sub = `google-${randomUUID()}`;
    const { email, secret } = await creator({ twoFactor: true, googleSub: sub });
    const { cookies } = await throughGoogle(
      { path: '/sign-in/social', callbackURL: '/admin' },
      { sub, email },
    );

    for (let attempt = 0; attempt < 5; attempt += 1) {
      expect((await call('/two-factor/verify-totp', { code: '000000' }, cookies)).status).toBe(401);
    }
    const afterLimit = await call('/two-factor/verify-totp', { code: totpCode(secret) }, cookies);

    expect(afterLimit.status).toBe(400);
    expect(await afterLimit.json()).toMatchObject({ code: 'TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE' });
    expect(await sessionEmail(nextCookies(afterLimit, cookies))).toBeNull();
  });

  it('signs in at once without two-step verification', async () => {
    const sub = `google-${randomUUID()}`;
    const { email } = await creator({ twoFactor: false, googleSub: sub });

    const { response, cookies } = await throughGoogle(
      { path: '/sign-in/social', callbackURL: '/admin' },
      { sub, email },
    );

    expect(response.status).toBe(302);
    expect(location(response).pathname).toBe('/admin');
    expect(await sessionEmail(cookies)).toBe(email);
  });

  it('links Google from the account screen without asking again', async () => {
    const { email, cookie } = await creator({ twoFactor: true });

    const { response, cookies } = await throughGoogle(
      { path: '/link-social', callbackURL: '/admin/account' },
      { sub: `google-${randomUUID()}`, email },
      cookie,
    );

    expect(response.status).toBe(302);
    expect(location(response).pathname).toBe('/admin/account');
    expect(await sessionEmail(cookies)).toBe(email);
  });

  it('has no other plugin that creates sessions past the second step', () => {
    // ADR 0016: the hook covers the credential sign-in (the plugin) and the OAuth callback. A plugin such as one-tap,
    // generic OAuth or email OTP signs in another way and needs the same check before it is added here. The magic
    // link has it: a link is only sent to, and only signs in, a student without two-step verification (ADR 0028,
    // students.test.ts).
    expect(auth.options.plugins?.map((plugin) => plugin.id)).toEqual([
      'organization',
      'magic-link',
      'two-factor',
    ]);
  });

  it('refuses the sign-in with an id token, which skips the redirect', async () => {
    const response = await call('/sign-in/social', {
      provider: 'google',
      idToken: { token: 'any.id.token' },
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: 'ID_TOKEN_SIGN_IN_DISABLED' });
  });
});

describe('"Continue with Google" while sign-up is closed (ADR 0047)', () => {
  const start = { path: '/sign-in/social', callbackURL: '/admin' } as const;

  it('makes no account for a new person and sends them back with an error', async () => {
    signUpOpen = false;
    const person = { sub: `google-${randomUUID()}`, email: `new-${randomUUID()}@example.com` };

    const { response, cookies } = await throughGoogle(start, person);

    expect(response.status).toBe(302);
    expect(location(response).searchParams.get('error')).toBe('unable_to_create_user');
    expect(await sessionEmail(cookies)).toBeNull();
    const { internalAdapter } = await auth.$context;
    expect(await internalAdapter.findUserByEmail(person.email)).toBeNull();
  });

  it('answers more people coming back at once than the pool has connections', async () => {
    signUpOpen = false;
    const starts = [];
    for (let person = 0; person < 40; person += 1) {
      const started = await call(start.path, {
        provider: 'google',
        callbackURL: start.callbackURL,
      });
      const { url } = (await started.json()) as { url: string };
      starts.push({
        state: new URL(url).searchParams.get('state') ?? '',
        cookies: nextCookies(started),
      });
    }
    googleAnswersFor({ sub: `google-${randomUUID()}`, email: `new-${randomUUID()}@example.com` });

    // The rule must not ask for a second connection inside the transaction that would save the account.
    const answers = await Promise.all(
      starts.map(({ state, cookies }) =>
        call(
          `/callback/google?code=google-code&state=${encodeURIComponent(state)}`,
          undefined,
          cookies,
        ),
      ),
    );

    for (const answer of answers) {
      expect(location(answer).searchParams.get('error')).toBe('unable_to_create_user');
    }
  });

  it('still signs in an account that has Google linked', async () => {
    const sub = `google-${randomUUID()}`;
    const { email } = await creator({ twoFactor: false, googleSub: sub });
    signUpOpen = false;

    const { cookies } = await throughGoogle(start, { sub, email });

    expect(await sessionEmail(cookies)).toBe(email);
  });

  it('makes an account for a new person while sign-up is open', async () => {
    const person = { sub: `google-${randomUUID()}`, email: `new-${randomUUID()}@example.com` };

    const { cookies } = await throughGoogle(start, person);

    expect(await sessionEmail(cookies)).toBe(person.email);
  });
});

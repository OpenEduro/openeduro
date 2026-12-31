import { randomUUID } from 'node:crypto';
import { withTenant } from '@openeduro/db';
import { handleOAuthUserInfo } from 'better-auth/oauth2';
import {
  createTestDatabase,
  testAppUrl,
  testDatabaseUrl,
  withDatabase,
  type TestDatabase,
} from '@openeduro/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  DEMO,
  createAuth,
  migrateAuth,
  seedDemo,
  tenantIdOf,
  type Auth,
  type EmailMessage,
} from '../src/index';

const BASE_URL = 'http://localhost:3000';
const PASSWORD = 'Correct horse 42';
const outbox: EmailMessage[] = [];

let db: TestDatabase;
let auth: Auth;
let ipCounter = 0;

/** A different client IP per request, so Better Auth's per-IP rate limits never couple unrelated tests. */
function nextIp(): string {
  ipCounter += 1;
  return `10.${(ipCounter >> 16) & 255}.${(ipCounter >> 8) & 255}.${ipCounter & 255}`;
}

function call(
  path: string,
  { body, ip = nextIp(), cookie }: { body?: unknown; ip?: string; cookie?: string } = {},
): Promise<Response> {
  return auth.handler(
    new Request(`${BASE_URL}/api/auth${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        'content-type': 'application/json',
        origin: BASE_URL,
        'x-forwarded-for': ip,
        ...(cookie ? { cookie } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
  );
}

function lastLinkTo(email: string): string {
  const message = outbox.findLast((m) => m.to === email);
  const link = message?.text.match(/https?:\/\/\S+/)?.[0];
  if (!link) throw new Error(`No link emailed to ${email}`);
  return link;
}

function sessionCookie(response: Response): string {
  return response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(';')[0])
    .join('; ');
}

async function signUp(email: string, extra: Record<string, unknown> = {}): Promise<Response> {
  return call('/sign-up/email', {
    body: { name: 'Anna Kowalska', email, password: PASSWORD, ...extra },
  });
}

async function verifiedUser(): Promise<{ email: string; cookie: string }> {
  const email = `user-${randomUUID()}@example.com`;
  expect((await signUp(email)).status).toBe(200);
  await call(
    new URL(lastLinkTo(email)).pathname.replace('/api/auth', '') +
      new URL(lastLinkTo(email)).search,
  );
  const signIn = await call('/sign-in/email', { body: { email, password: PASSWORD } });
  expect(signIn.status).toBe(200);
  return { email, cookie: sessionCookie(signIn) };
}

beforeAll(async () => {
  db = await createTestDatabase({ entities: [] });
  await migrateAuth({ adminUrl: withDatabase(testDatabaseUrl(), db.dbName) });
  auth = createAuth({
    databaseUrl: withDatabase(testAppUrl(), db.dbName),
    baseURL: BASE_URL,
    secret: 'test-secret-that-is-at-least-32-characters-long',
    email: { send: async (message) => void outbox.push(message) },
    // Many tests here create organizations; the open-source one-per-installation rule has its own file.
    organizationPolicy: () => true,
    signUpPolicy: () => true,
  });
});

afterAll(async () => {
  await auth?.close();
  await db?.drop();
});

describe('sign up (ADR 0009)', () => {
  it('creates a user with a UUID id and emails a verification link', async () => {
    const email = `new-${randomUUID()}@example.com`;
    const response = await signUp(email);
    const { user } = (await response.json()) as { user: { id: string } };

    expect(response.status).toBe(200);
    expect(user.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(lastLinkTo(email)).toContain('/api/auth/verify-email?token=');
  });

  it.each([
    ['too short', 'abc12', 'PASSWORD_TOO_SHORT'],
    ['without a digit', 'onlyletters', 'PASSWORD_NEEDS_LETTER_AND_DIGIT'],
    ['without a letter', '1234567890', 'PASSWORD_NEEDS_LETTER_AND_DIGIT'],
  ])('rejects a password %s', async (_case, password, code) => {
    const response = await signUp(`weak-${randomUUID()}@example.com`, { password });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code });
  });

  it('signs up without a terms checkbox and records no acceptance it never showed (ADR 0013)', async () => {
    const email = `no-terms-${randomUUID()}@example.com`;

    const response = await signUp(email);
    const rows = await db.orm.em
      .getConnection()
      .execute('select "termsAcceptedAt" from auth."user" where email = ?', [email]);

    expect(response.status).toBe(200);
    expect(rows[0]?.termsAcceptedAt).toBeNull();
  });

  it.each([
    'https://evil.example/steal',
    '//evil.example/steal',
    '/\\evil.example/steal',
    'javascript:alert(1)',
    '/\t/evil.example',
  ])('rejects the redirect target %j (no open redirect from our emails)', async (target) => {
    const response = await signUp(`redirect-${randomUUID()}@example.com`, { callbackURL: target });

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: 'INVALID_REDIRECT' });
  });

  it('rejects a verification link whose callback was swapped for another origin', async () => {
    const email = `swap-${randomUUID()}@example.com`;
    await signUp(email, { callbackURL: '/welcome' });
    const link = new URL(lastLinkTo(email));
    link.searchParams.set('callbackURL', 'https://evil.example/steal');

    const response = await call(link.pathname.replace('/api/auth', '') + link.search);

    expect(response.status).toBe(403);
    expect(response.headers.get('location')).toBeNull();
  });

  it('keeps a relative callback on our own origin', async () => {
    const email = `relative-${randomUUID()}@example.com`;
    await signUp(email, { callbackURL: '/welcome' });
    const link = new URL(lastLinkTo(email));

    const response = await call(link.pathname.replace('/api/auth', '') + link.search);

    expect(new URL(response.headers.get('location') ?? '', BASE_URL).origin).toBe(BASE_URL);
  });

  it('rejects a name shorter than 2 characters', async () => {
    const response = await signUp(`name-${randomUUID()}@example.com`, { name: 'A' });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: 'NAME_LENGTH' });
  });

  it('tells that an account already exists (accepted trade-off, see ADR 0009)', async () => {
    const email = `taken-${randomUUID()}@example.com`;
    await signUp(email);

    const response = await signUp(email);

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: 'USER_ALREADY_EXISTS' });
  });
});

describe('sign in', () => {
  it('refuses an unverified email address', async () => {
    const email = `unverified-${randomUUID()}@example.com`;
    await signUp(email);

    const response = await call('/sign-in/email', { body: { email, password: PASSWORD } });

    expect(response.status).toBe(403);
  });

  it('emails a new verification link when an unverified user signs in with the right password (ADR 0013)', async () => {
    const email = `resend-${randomUUID()}@example.com`;
    await signUp(email);
    const sentTo = () => outbox.filter((m) => m.to === email).length;
    const afterSignUp = sentTo();

    await call('/sign-in/email', { body: { email, password: 'Wrong password 1' } });
    const afterWrongPassword = sentTo();
    const response = await call('/sign-in/email', {
      body: { email, password: PASSWORD, callbackURL: '/login?verified=1' },
    });

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: 'EMAIL_NOT_VERIFIED' });
    expect(afterWrongPassword).toBe(afterSignUp);
    expect(sentTo()).toBe(afterSignUp + 1);
    expect(lastLinkTo(email)).toContain(`callbackURL=${encodeURIComponent('/login?verified=1')}`);
  });

  it('does not sign in automatically when the verification link is opened', async () => {
    const email = `noauto-${randomUUID()}@example.com`;
    await signUp(email);
    const link = new URL(lastLinkTo(email));

    const verify = await call(link.pathname.replace('/api/auth', '') + link.search);

    expect(verify.headers.getSetCookie().some((c) => c.includes('session_token'))).toBe(false);
  });

  it('signs in after the email is verified', async () => {
    const { cookie } = await verifiedUser();
    const session = await call('/get-session', { cookie });

    expect(session.status).toBe(200);
    expect(await session.json()).toMatchObject({ user: { emailVerified: true } });
  });

  it('allows 5 sign-in attempts per 15 minutes from one IP, then answers 429', async () => {
    const ip = '203.0.113.7';
    const body = { email: `nobody-${randomUUID()}@example.com`, password: 'Wrong password 1' };
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 6; attempt += 1) {
      statuses.push((await call('/sign-in/email', { body, ip })).status);
    }
    const otherIp = await call('/sign-in/email', { body, ip: '203.0.113.8' });

    expect(statuses.slice(0, 5)).not.toContain(429);
    expect(statuses[5]).toBe(429);
    expect(otherIp.status).not.toBe(429);
  });
});

describe('trusted proxies', () => {
  it('keys the sign-in limit on the first untrusted hop, ignoring spoofed entries on the left', async () => {
    const proxied = createAuth({
      databaseUrl: withDatabase(testAppUrl(), db.dbName),
      baseURL: BASE_URL,
      secret: 'test-secret-that-is-at-least-32-characters-long',
      email: { send: async () => undefined },
      trustedProxies: ['127.0.0.1'],
    });
    try {
      const statuses: number[] = [];
      for (let attempt = 0; attempt < 6; attempt += 1) {
        const response = await proxied.handler(
          new Request(`${BASE_URL}/api/auth/sign-in/email`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              origin: BASE_URL,
              'x-forwarded-for': `198.18.0.${attempt}, 203.0.113.99, 127.0.0.1`,
            },
            body: JSON.stringify({
              email: `x-${randomUUID()}@example.com`,
              password: 'Wrong password 1',
            }),
          }),
        );
        statuses.push(response.status);
      }

      expect(statuses[5]).toBe(429);
    } finally {
      await proxied.close();
    }
  });
});

describe('account settings', () => {
  it('applies the password rules when changing the password', async () => {
    const { cookie } = await verifiedUser();

    const response = await call('/change-password', {
      body: { currentPassword: PASSWORD, newPassword: 'onlyletters' },
      cookie,
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: 'PASSWORD_NEEDS_LETTER_AND_DIGIT' });
  });

  it('applies the name rules when updating the profile', async () => {
    const { cookie } = await verifiedUser();

    const response = await call('/update-user', { body: { name: 'A' }, cookie });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: 'NAME_LENGTH' });
  });

  it('encrypts OAuth tokens at rest', () => {
    expect(auth.options.account?.encryptOAuthTokens).toBe(true);
  });
});

describe('Google sign-in (ADR 0013)', () => {
  it('never joins Google to an existing account with the same address on its own', async () => {
    // Someone may have registered the victim's address with their own password; joining Google to that account
    // would share it with them. The handler only reads the auth context on this path, so a bare one is enough.
    const { email } = await verifiedUser();
    const context = { context: await auth.$context } as unknown as Parameters<
      typeof handleOAuthUserInfo
    >[0];

    const result = await handleOAuthUserInfo(context, {
      userInfo: { id: 'google-1', email, name: 'Anna Kowalska', emailVerified: true },
      account: { providerId: 'google', accountId: `google-${randomUUID()}` },
    });

    const accounts = await db.orm.em
      .getConnection()
      .execute(
        'select "providerId" from auth.account where "userId" = (select id from auth."user" where email = ?)',
        [email],
      );

    expect(result).toMatchObject({ error: 'account not linked', data: null });
    expect(accounts.map((account) => account.providerId)).toEqual(['credential']);
    expect(auth.options.account?.accountLinking?.disableImplicitLinking).toBe(true);
  });
});

describe('password reset', () => {
  it('answers the same for unknown and known addresses, and emails only the known one', async () => {
    const { email } = await verifiedUser();
    const before = outbox.length;

    const known = await call('/request-password-reset', {
      body: { email, redirectTo: '/new-password' },
    });
    const unknown = await call('/request-password-reset', {
      body: { email: `ghost-${randomUUID()}@example.com`, redirectTo: '/new-password' },
    });

    expect(known.status).toBe(unknown.status);
    expect(await known.json()).toEqual(await unknown.json());
    expect(outbox.slice(before).map((m) => m.to)).toEqual([email]);
  });

  it('sets a new password, rejects the old one and signs out other sessions', async () => {
    const { email, cookie } = await verifiedUser();
    await call('/request-password-reset', { body: { email, redirectTo: '/new-password' } });
    const resetLink = new URL(lastLinkTo(email));
    const redirect = await call(resetLink.pathname.replace('/api/auth', '') + resetLink.search);
    const token = new URL(redirect.headers.get('location') ?? '', BASE_URL).searchParams.get(
      'token',
    );
    const newPassword = 'Brand new secret 7';

    const reset = await call('/reset-password', { body: { token, newPassword } });
    const oldSignIn = await call('/sign-in/email', {
      body: { email, password: PASSWORD },
      ip: '198.51.100.9',
    });
    const newSignIn = await call('/sign-in/email', {
      body: { email, password: newPassword },
      ip: '198.51.100.9',
    });
    const oldSession = await call('/get-session', { cookie });

    expect(reset.status).toBe(200);
    expect(oldSignIn.status).toBe(401);
    expect(newSignIn.status).toBe(200);
    expect(await oldSession.json()).toBeNull();
  });

  it('accepts a reset token only once', async () => {
    const { email } = await verifiedUser();
    await call('/request-password-reset', { body: { email, redirectTo: '/new-password' } });
    const resetLink = new URL(lastLinkTo(email));
    const redirect = await call(resetLink.pathname.replace('/api/auth', '') + resetLink.search);
    const token = new URL(redirect.headers.get('location') ?? '', BASE_URL).searchParams.get(
      'token',
    );

    const first = await call('/reset-password', {
      body: { token, newPassword: 'First new pass 1' },
    });
    const second = await call('/reset-password', {
      body: { token, newPassword: 'Second new pass 2' },
    });

    expect(first.status).toBe(200);
    expect(second.status).toBe(400);
  });

  it('applies the password rules to the new password', async () => {
    const { email } = await verifiedUser();
    await call('/request-password-reset', { body: { email, redirectTo: '/new-password' } });
    const resetLink = new URL(lastLinkTo(email));
    const redirect = await call(resetLink.pathname.replace('/api/auth', '') + resetLink.search);
    const token = new URL(redirect.headers.get('location') ?? '', BASE_URL).searchParams.get(
      'token',
    );

    const reset = await call('/reset-password', { body: { token, newPassword: 'onlyletters' } });

    expect(reset.status).toBe(400);
    expect(await reset.json()).toMatchObject({ code: 'PASSWORD_NEEDS_LETTER_AND_DIGIT' });
  });
});

describe('organizations are tenants', () => {
  it('creates an organization whose UUID works as a tenant id', async () => {
    const { cookie } = await verifiedUser();
    const created = await call('/organization/create', {
      body: { name: 'Akademia Testowa', slug: `akademia-${randomUUID().slice(0, 8)}` },
      cookie,
    });
    const { id } = (await created.json()) as { id: string };
    const session = (await (await call('/get-session', { cookie })).json()) as Parameters<
      typeof tenantIdOf
    >[0];

    expect(created.status).toBe(200);
    expect(tenantIdOf(session)).toBe(id);
    await expect(withTenant(db.orm, id, async () => 'ok')).resolves.toBe('ok');
  });

  it.each([
    [{ name: 'A', slug: 'akademia-a' }, 'PLATFORM_NAME_LENGTH'],
    [{ name: 'Akademia', slug: 'Akademia_A' }, 'PLATFORM_ADDRESS_FORMAT'],
    [{ name: 'Akademia', slug: 'admin' }, 'PLATFORM_ADDRESS_RESERVED'],
  ])('applies the platform rules when creating %j (ADR 0014)', async (body, code) => {
    const { cookie } = await verifiedUser();

    const response = await call('/organization/create', { body, cookie });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code });
  });

  it.each([
    [
      '/organization/create',
      { name: 'Akademia', slug: 'logo-test', logo: 'https://evil.example/x.png' },
    ],
    ['/organization/create', { name: 'Akademia', slug: 'meta-test', metadata: { plan: 'free' } }],
  ])('refuses %s fields onboarding does not set (ADR 0014)', async (path, body) => {
    const { cookie } = await verifiedUser();

    const response = await call(path, { body, cookie });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: 'PLATFORM_FIELD_NOT_SUPPORTED' });
  });

  it('lets owners, not members, change a platform, and never deletes one over the API', async () => {
    const owner = await verifiedUser();
    const member = await verifiedUser();
    const created = await call('/organization/create', {
      body: { name: 'Akademia', slug: `owned-${randomUUID().slice(0, 8)}` },
      cookie: owner.cookie,
    });
    const { id: organizationId } = (await created.json()) as { id: string };
    const ctx = await auth.$context;
    const memberUser = await ctx.internalAdapter.findUserByEmail(member.email);
    await auth.api.addMember({
      body: { userId: memberUser?.user.id ?? '', organizationId, role: 'member' },
    });
    await call('/organization/set-active', { body: { organizationId }, cookie: member.cookie });

    const ownerMay = await auth.canManageOrganization(new Headers({ cookie: owner.cookie }));
    const memberMay = await auth.canManageOrganization(new Headers({ cookie: member.cookie }));
    const deleted = await call('/organization/delete', {
      body: { organizationId },
      cookie: owner.cookie,
    });

    expect(ownerMay).toBe(true);
    expect(memberMay).toBe(false);
    expect(deleted.status).toBe(404);
  });

  it('lets only the owner delete a platform from the panel (ADR 0015)', async () => {
    const owner = await verifiedUser();
    const admin = await verifiedUser();
    const created = await call('/organization/create', {
      body: { name: 'Akademia', slug: `deleted-${randomUUID().slice(0, 8)}` },
      cookie: owner.cookie,
    });
    const { id: organizationId } = (await created.json()) as { id: string };
    const ctx = await auth.$context;
    const adminUser = await ctx.internalAdapter.findUserByEmail(admin.email);
    await auth.api.addMember({
      body: { userId: adminUser?.user.id ?? '', organizationId, role: 'admin' },
    });
    await call('/organization/set-active', { body: { organizationId }, cookie: admin.cookie });

    const ownerMay = await auth.canDeleteOrganization(new Headers({ cookie: owner.cookie }));
    const adminMay = await auth.canDeleteOrganization(new Headers({ cookie: admin.cookie }));
    const anonymousMay = await auth.canDeleteOrganization(new Headers());

    expect(ownerMay).toBe(true);
    expect(adminMay).toBe(false);
    expect(anonymousMay).toBe(false);
  });

  it('applies the platform rules when renaming or moving a platform', async () => {
    const { cookie } = await verifiedUser();
    await call('/organization/create', {
      body: { name: 'Akademia', slug: `rename-${randomUUID().slice(0, 8)}` },
      cookie,
    });

    const badName = await call('/organization/update', { body: { data: { name: 'A' } }, cookie });
    const badSlug = await call('/organization/update', { body: { data: { slug: 'api' } }, cookie });

    const badLogo = await call('/organization/update', {
      body: { data: { logo: 'https://evil.example/x.png' } },
      cookie,
    });

    expect(await badName.json()).toMatchObject({ code: 'PLATFORM_NAME_LENGTH' });
    expect(await badSlug.json()).toMatchObject({ code: 'PLATFORM_ADDRESS_RESERVED' });
    expect(await badLogo.json()).toMatchObject({ code: 'PLATFORM_FIELD_NOT_SUPPORTED' });
  });
});

describe('database', () => {
  it('keeps auth tables in the auth schema and migrates idempotently', async () => {
    const tables = await db.orm.em
      .getConnection()
      .execute("select table_name from information_schema.tables where table_schema = 'auth'");
    const again = await migrateAuth({ adminUrl: withDatabase(testDatabaseUrl(), db.dbName) });

    expect(tables.map((t) => t.table_name)).toEqual(
      expect.arrayContaining([
        'user',
        'session',
        'account',
        'verification',
        'organization',
        'member',
      ]),
    );
    expect(again).toEqual([]);
  });
});

describe('demo seed (pnpm db:seed)', () => {
  it('creates Anna and Akademia Anny once, verified and ready to sign in', async () => {
    const first = await seedDemo(auth);
    const second = await seedDemo(auth);
    const signIn = await call('/sign-in/email', {
      body: { email: DEMO.email, password: DEMO.password },
    });
    const members = await db.orm.em
      .getConnection()
      .execute('select role from auth.member where "userId" = ? and "organizationId" = ?', [
        first.userId,
        first.organizationId,
      ]);

    expect(first.created).toBe(true);
    expect(second).toEqual({ ...first, created: false });
    expect(signIn.status).toBe(200);
    expect(members).toEqual([{ role: 'owner' }]);
  });

  it('recovers from a half-finished run by creating what is missing', async () => {
    const before = await seedDemo(auth);
    await db.orm.em
      .getConnection()
      .execute('delete from auth.member where "organizationId" = ?', [before.organizationId]);
    await db.orm.em
      .getConnection()
      .execute('delete from auth.organization where id = ?', [before.organizationId]);

    const after = await seedDemo(auth);

    expect(after.userId).toBe(before.userId);
    expect(after.organizationId).not.toBe(before.organizationId);
    expect(after.created).toBe(true);
  });

  it('signs Anna in with Akademia Anny as the active organization (her tenant)', async () => {
    const { organizationId } = await seedDemo(auth);
    const signIn = await call('/sign-in/email', {
      body: { email: DEMO.email, password: DEMO.password },
    });
    const session = (await (
      await call('/get-session', { cookie: sessionCookie(signIn) })
    ).json()) as Parameters<typeof tenantIdOf>[0];

    expect(tenantIdOf(session)).toBe(organizationId);
  });

  it('starts a new session in the oldest of several organizations', async () => {
    const { email, cookie } = await verifiedUser();
    const create = async (slug: string) =>
      (
        (await (
          await call('/organization/create', { body: { name: slug, slug }, cookie })
        ).json()) as { id: string }
      ).id;
    const first = await create(`first-${randomUUID().slice(0, 8)}`);
    await create(`second-${randomUUID().slice(0, 8)}`);

    const signIn = await call('/sign-in/email', { body: { email, password: PASSWORD } });
    const session = (await (
      await call('/get-session', { cookie: sessionCookie(signIn) })
    ).json()) as Parameters<typeof tenantIdOf>[0];

    expect(tenantIdOf(session)).toBe(first);
  });
});

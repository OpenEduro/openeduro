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
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createAuth,
  deletePlatformAccounts,
  listUserSessions,
  MAX_LISTED_SESSIONS,
  migrateAuth,
  type Auth,
  type EmailMessage,
} from '../src/index';

// PLAN 1.7, the account screen (mockup Account) and platform deletion (ADR 0015).

const BASE_URL = 'http://localhost:3000';
const PASSWORD = 'Correct horse 42';
const outbox: EmailMessage[] = [];

let db: TestDatabase;
let auth: Auth;
let ipCounter = 0;

function call(path: string, body?: unknown, cookie?: string): Promise<Response> {
  ipCounter += 1;
  return auth.handler(
    new Request(`${BASE_URL}/api/auth${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        'content-type': 'application/json',
        origin: BASE_URL,
        'x-forwarded-for': `10.7.${(ipCounter >> 8) & 255}.${ipCounter & 255}`,
        'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) Chrome/130.0 Safari/537.36',
        ...(cookie ? { cookie } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
  );
}

const cookieOf = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ');

const linkTo = (email: string) =>
  outbox.findLast((m) => m.to === email)?.text.match(/https?:\/\/\S+/)?.[0] ?? '';

async function signedInUser(): Promise<{ email: string; userId: string; cookie: string }> {
  const email = `account-${randomUUID()}@example.com`;
  await call('/sign-up/email', { name: 'Ewa Testowa', email, password: PASSWORD });
  const ctx = await auth.$context;
  const found = await ctx.internalAdapter.findUserByEmail(email);
  if (!found) throw new Error('sign-up failed');
  await ctx.internalAdapter.updateUser(found.user.id, { emailVerified: true });
  const signIn = await call('/sign-in/email', { email, password: PASSWORD });
  return { email, userId: found.user.id, cookie: cookieOf(signIn) };
}

async function session(cookie: string): Promise<{ user: Record<string, unknown> } | null> {
  return (await (await call('/get-session', undefined, cookie)).json()) as never;
}

beforeAll(async () => {
  db = await createTestDatabase({ entities: [] });
  await migrateAuth({ adminUrl: withDatabase(testDatabaseUrl(), db.dbName) });
  auth = createAuth({
    databaseUrl: withDatabase(testAppUrl(), db.dbName),
    baseURL: BASE_URL,
    secret: 'test-secret-that-is-at-least-32-characters-long',
    email: { send: async (message) => void outbox.push(message) },
    organizationPolicy: () => true,
  });
});

afterAll(async () => {
  await auth?.close();
  await db?.drop();
});

describe('profile', () => {
  it('stores the panel language on the user and refuses other languages', async () => {
    const { cookie } = await signedInUser();

    const english = await call('/update-user', { locale: 'en' }, cookie);
    const german = await call('/update-user', { locale: 'de' }, cookie);

    expect(english.status).toBe(200);
    expect((await session(cookie))?.user.locale).toBe('en');
    expect(german.status).toBe(400);
    expect(await german.json()).toMatchObject({ code: 'LOCALE_NOT_SUPPORTED' });
  });

  it('refuses an unknown panel language at sign-up too', async () => {
    const response = await call('/sign-up/email', {
      name: 'Anna Kowalska',
      email: `locale-${randomUUID()}@example.com`,
      password: PASSWORD,
      locale: 'x'.repeat(5000),
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: 'LOCALE_NOT_SUPPORTED' });
  });

  it('changes the email after the link on the new address, and tells the old address', async () => {
    const { email, cookie } = await signedInUser();
    const newEmail = `new-${randomUUID()}@example.com`;

    const requested = await call(
      '/change-email',
      { newEmail, callbackURL: '/admin/account?email=changed' },
      cookie,
    );
    const notice = outbox.findLast((m) => m.to === email);
    const link = new URL(linkTo(newEmail));
    await call(link.pathname.replace('/api/auth', '') + link.search, undefined, cookie);

    expect(requested.status).toBe(200);
    expect(outbox.findLast((m) => m.to === newEmail)?.subject).toBe('Potwierdź nowy adres e-mail');
    expect(notice?.subject).toBe('Zmiana adresu e-mail konta');
    expect(notice?.text).toContain(newEmail);
    expect((await session(cookie))?.user.email).toBe(newEmail);
  });
});

describe('two-factor authentication (TOTP)', () => {
  it('turns on after the first code, then asks for a code at sign-in; a backup code works once', async () => {
    const { email, cookie } = await signedInUser();

    const enable = await call('/two-factor/enable', { password: PASSWORD }, cookie);
    const { totpURI, backupCodes } = (await enable.json()) as {
      totpURI: string;
      backupCodes: string[];
    };
    const beforeVerify = (await session(cookie))?.user.twoFactorEnabled;
    const secret = totpSecretOf(totpURI);
    const verify = await call('/two-factor/verify-totp', { code: totpCode(secret) }, cookie);

    const challenge = await call('/sign-in/email', { email, password: PASSWORD });
    const challengeCookie = cookieOf(challenge);
    const withCode = await call(
      '/two-factor/verify-totp',
      { code: totpCode(secret) },
      challengeCookie,
    );
    const second = cookieOf(await call('/sign-in/email', { email, password: PASSWORD }));
    const backup = await call('/two-factor/verify-backup-code', { code: backupCodes[0] }, second);
    const third = cookieOf(await call('/sign-in/email', { email, password: PASSWORD }));
    const reused = await call('/two-factor/verify-backup-code', { code: backupCodes[0] }, third);

    expect(totpURI).toMatch(/^otpauth:\/\/totp\/OpenEduro:/);
    expect(backupCodes).toHaveLength(10);
    expect(beforeVerify).toBe(false);
    expect(verify.status).toBe(200);
    expect(await challenge.json()).toMatchObject({ twoFactorRedirect: true });
    expect(withCode.status).toBe(200);
    expect(cookieOf(withCode)).toContain('session_token');
    expect(backup.status).toBe(200);
    expect(reused.status).toBe(401);
  });
});

describe('listUserSessions (the account screen)', () => {
  it('lists the sessions without their tokens and marks the current one', async () => {
    const { email, userId, cookie } = await signedInUser();
    await call('/sign-in/email', { email, password: PASSWORD });
    const current = (await (await call('/get-session', undefined, cookie)).json()) as {
      session: { id: string };
    };

    const sessions = await listUserSessions(auth, userId, current.session.id);

    expect(sessions).toHaveLength(2);
    expect(sessions.filter((listed) => listed.current)).toHaveLength(1);
    for (const listed of sessions) {
      expect(Object.keys(listed).sort()).toEqual(
        ['current', 'id', 'lastActiveAt', 'userAgent'].sort(),
      );
    }
  });

  it('keeps the current session and the newest others when there are many', async () => {
    const { userId, cookie } = await signedInUser();
    const current = (await (await call('/get-session', undefined, cookie)).json()) as {
      session: { id: string };
    };
    const ctx = await auth.$context;
    // More than Better Auth's default page of 100, all newer than the current session.
    for (let index = 0; index < 105; index += 1) {
      await ctx.internalAdapter.createSession(userId);
    }

    const sessions = await listUserSessions(auth, userId, current.session.id);

    expect(sessions).toHaveLength(MAX_LISTED_SESSIONS);
    expect(sessions[0]).toMatchObject({ id: current.session.id, current: true });
    expect(sessions.filter((listed) => listed.current)).toHaveLength(1);
  });
});

describe('deletePlatformAccounts (platform deletion, ADR 0015)', () => {
  it('deletes the organization and its members, keeping people who belong to another one', async () => {
    const owner = await signedInUser();
    const shared = await signedInUser();
    const created = await call(
      '/organization/create',
      { name: 'Do usunięcia', slug: `gone-${randomUUID().slice(0, 8)}` },
      owner.cookie,
    );
    const { id: organizationId } = (await created.json()) as { id: string };
    const other = await call(
      '/organization/create',
      { name: 'Zostaje', slug: `stays-${randomUUID().slice(0, 8)}` },
      shared.cookie,
    );
    const { id: otherId } = (await other.json()) as { id: string };
    await auth.api.addMember({ body: { userId: shared.userId, organizationId, role: 'member' } });

    await deletePlatformAccounts(auth, organizationId);
    const ctx = await auth.$context;

    expect(
      await ctx.adapter.findOne({
        model: 'organization',
        where: [{ field: 'id', value: organizationId }],
      }),
    ).toBeNull();
    expect(await ctx.internalAdapter.findUserById(owner.userId)).toBeNull();
    expect(await ctx.internalAdapter.findUserById(shared.userId)).not.toBeNull();
    expect(
      await ctx.adapter.findOne({
        model: 'organization',
        where: [{ field: 'id', value: otherId }],
      }),
    ).not.toBeNull();
    expect(await session(owner.cookie)).toBeNull();
  });
});

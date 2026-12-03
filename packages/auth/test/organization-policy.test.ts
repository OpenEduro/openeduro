import { randomUUID } from 'node:crypto';
import {
  createTestDatabase,
  testAppUrl,
  testDatabaseUrl,
  withDatabase,
  type TestDatabase,
} from '@openeduro/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAuth, migrateAuth, type Auth, type EmailMessage } from '../src/index';

// The open-source default: one organization (platform) per installation (ADR 0002, 0014). A fresh database per
// file, because the rule depends on how many organizations exist.

const BASE_URL = 'http://localhost:3000';
const PASSWORD = 'Correct horse 42';
const outbox: EmailMessage[] = [];

let db: TestDatabase;
let auth: Auth;
let ipCounter = 0;

function call(path: string, body: unknown, cookie?: string): Promise<Response> {
  ipCounter += 1;
  return auth.handler(
    new Request(`${BASE_URL}/api/auth${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: BASE_URL,
        'x-forwarded-for': `10.9.${(ipCounter >> 8) & 255}.${ipCounter & 255}`,
        ...(cookie ? { cookie } : {}),
      },
      body: JSON.stringify(body),
    }),
  );
}

/** A verified, signed-in user: their id and session cookie. */
async function signedInUser(): Promise<{ userId: string; cookie: string }> {
  const email = `policy-${randomUUID()}@example.com`;
  await call('/sign-up/email', { name: 'Ewa Testowa', email, password: PASSWORD });
  const ctx = await auth.$context;
  const found = await ctx.internalAdapter.findUserByEmail(email);
  if (!found) throw new Error('sign-up failed');
  await ctx.internalAdapter.updateUser(found.user.id, { emailVerified: true });
  const signIn = await call('/sign-in/email', { email, password: PASSWORD });
  const cookie = signIn.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ');
  return { userId: found.user.id, cookie };
}

beforeAll(async () => {
  db = await createTestDatabase({ entities: [] });
  await migrateAuth({ adminUrl: withDatabase(testDatabaseUrl(), db.dbName) });
  auth = createAuth({
    databaseUrl: withDatabase(testAppUrl(), db.dbName),
    baseURL: BASE_URL,
    secret: 'test-secret-that-is-at-least-32-characters-long',
    email: { send: async (message) => void outbox.push(message) },
  });
});

afterAll(async () => {
  await auth?.close();
  await db?.drop();
});

describe('one platform per installation (open-source default, ADR 0014)', () => {
  it('lets the first user create the platform and refuses a second one, also over HTTP', async () => {
    const first = await signedInUser();
    const second = await signedInUser();

    const before = await auth.canCreateOrganization(first.userId);
    const created = await call(
      '/organization/create',
      { name: 'Akademia Anny', slug: 'akademia-anny' },
      first.cookie,
    );
    const refused = await call(
      '/organization/create',
      { name: 'Druga platforma', slug: 'druga-platforma' },
      second.cookie,
    );

    expect(before).toBe(true);
    expect(created.status).toBe(200);
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({
      code: 'YOU_ARE_NOT_ALLOWED_TO_CREATE_A_NEW_ORGANIZATION',
    });
    expect(await auth.canCreateOrganization(second.userId)).toBe(false);
  });
});

import { randomUUID } from 'node:crypto';
import {
  createTestDatabase,
  testAppUrl,
  testDatabaseUrl,
  withDatabase,
  type TestDatabase,
} from '@openeduro/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createAuth, migrateAuth, type Auth, type AuthConfig } from '../src/index';

// ADR 0047: the open-source app takes sign-ups until the installation has its platform. A fresh database per file,
// because the rule depends on how many organizations exist. Google's side is in google-two-factor.test.ts.

const BASE_URL = 'http://localhost:3000';
const PASSWORD = 'Correct horse 42';

let db: TestDatabase;
let auth: Auth;
let hosted: Auth;
let ipCounter = 0;

function newAuth(extra: Partial<AuthConfig> = {}): Auth {
  return createAuth({
    databaseUrl: withDatabase(testAppUrl(), db.dbName),
    baseURL: BASE_URL,
    secret: 'test-secret-that-is-at-least-32-characters-long',
    email: { send: async () => undefined },
    ...extra,
  });
}

function signUp(body: Record<string, unknown>, on: Auth = auth): Promise<Response> {
  ipCounter += 1;
  return on.handler(
    new Request(`${BASE_URL}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: BASE_URL,
        'x-forwarded-for': `10.8.${(ipCounter >> 8) & 255}.${ipCounter & 255}`,
      },
      body: JSON.stringify({ name: 'Ewa Testowa', password: PASSWORD, ...body }),
    }),
  );
}

const newEmail = () => `sign-up-${randomUUID()}@example.com`;

const userOf = async (email: string) =>
  (await (await auth.$context).internalAdapter.findUserByEmail(email))?.user ?? null;

/** The installation gets its platform; returns how to delete it again. */
async function withPlatform(): Promise<() => Promise<void>> {
  const { adapter } = await auth.$context;
  const platform = await adapter.create<Record<string, unknown>, { id: string }>({
    model: 'organization',
    data: { name: 'Akademia Anny', slug: `a-${randomUUID().slice(0, 8)}`, createdAt: new Date() },
  });
  return () =>
    adapter.delete({ model: 'organization', where: [{ field: 'id', value: platform.id }] });
}

let deletePlatform: (() => Promise<void>) | undefined;

beforeAll(async () => {
  db = await createTestDatabase({ entities: [] });
  await migrateAuth({ adminUrl: withDatabase(testDatabaseUrl(), db.dbName) });
  auth = newAuth();
  hosted = newAuth({ signUpPolicy: () => true });
});

afterEach(async () => {
  await deletePlatform?.();
  deletePlatform = undefined;
});

afterAll(async () => {
  await auth?.close();
  await hosted?.close();
  await db?.drop();
});

describe('sign-up closes once the installation has a platform (ADR 0047)', () => {
  it('takes sign-ups while there is no platform, also after the first account', async () => {
    expect(await auth.canSignUp()).toBe(true);
    expect((await signUp({ email: newEmail() })).status).toBe(200);
    expect((await signUp({ email: newEmail() })).status).toBe(200);
  });

  it('refuses everybody the same way, whatever they send', async () => {
    const taken = newEmail();
    const unknown = newEmail();
    await signUp({ email: taken });
    deletePlatform = await withPlatform();

    const answers = await Promise.all(
      [
        { email: taken },
        { email: unknown },
        { email: taken, password: 'short' },
        { email: unknown, name: '' },
      ].map(async (body) => {
        const response = await signUp(body);
        return { status: response.status, body: await response.json() };
      }),
    );

    expect(await auth.canSignUp()).toBe(false);
    for (const answer of answers) {
      expect(answer).toEqual({
        status: 403,
        body: { code: 'SIGN_UP_CLOSED', message: 'SIGN_UP_CLOSED' },
      });
    }
    expect(await userOf(unknown)).toBeNull();
  });

  it('opens again after the platform is deleted', async () => {
    await (
      await withPlatform()
    )();

    expect(await auth.canSignUp()).toBe(true);
    expect((await signUp({ email: newEmail() })).status).toBe(200);
  });

  it('leaves the server itself free to create accounts (seeds)', async () => {
    deletePlatform = await withPlatform();
    const email = newEmail();

    await auth.api.signUpEmail({ body: { name: 'Anna Kowalska', email, password: PASSWORD } });

    expect(await userOf(email)).not.toBeNull();
  });

  it('follows the rule of a hosted edition instead of the default', async () => {
    deletePlatform = await withPlatform();

    expect(await hosted.canSignUp()).toBe(true);
    expect((await signUp({ email: newEmail() }, hosted)).status).toBe(200);
  });
});

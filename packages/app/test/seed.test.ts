import { createAuth, DEMO, type Auth, type EmailMessage } from '@openeduro/auth';
import { filesModule } from '@openeduro/files';
import { testStorage } from '@openeduro/files/testing';
import { i18nModule } from '@openeduro/i18n';
import { organizationModule } from '@openeduro/organization';
import { testAppUrl, withDatabase } from '@openeduro/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedAll } from '../src/seed';
import { createPlatformTestDatabase, type PlatformTestDatabase } from './harness';

// `pnpm db:seed` (PLAN 2.3a): next to Anna and Akademia Anny, the demo student Tomasz, who signs in on the student
// area with his password.

const BASE_URL = 'http://localhost:3000';
let db: PlatformTestDatabase;
let auth: Auth;
const outbox: EmailMessage[] = [];

beforeAll(async () => {
  db = await createPlatformTestDatabase([
    i18nModule,
    filesModule({ storage: testStorage }),
    organizationModule,
  ]);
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

function signIn(email: string, password: string): Promise<Response> {
  return auth.handler(
    new Request(`${BASE_URL}/api/auth/sign-in/email`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: BASE_URL,
        'x-forwarded-for': '10.0.0.7',
      },
      body: JSON.stringify({ email, password }),
    }),
  );
}

describe('demo seed (pnpm db:seed)', () => {
  it('adds Tomasz once: a verified student of Akademia Anny who signs in with his password', async () => {
    await seedAll(auth, db.orm);
    await seedAll(auth, db.orm);
    const ctx = await auth.$context;
    const found = await ctx.internalAdapter.findUserByEmail(DEMO.student.email, {
      includeAccounts: true,
    });
    const organization = await ctx.adapter.findOne<{ id: string }>({
      model: 'organization',
      where: [{ field: 'slug', value: DEMO.organization.slug }],
    });

    expect(found?.user).toMatchObject({ name: DEMO.student.name, emailVerified: true });
    expect(found?.accounts.filter((account) => account.providerId === 'credential')).toHaveLength(
      1,
    );
    expect(await auth.memberRole(organization?.id ?? '', found?.user.id ?? '')).toBe('student');
    expect((await signIn(DEMO.student.email, DEMO.student.password)).status).toBe(200);
  });
});

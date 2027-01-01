import { randomUUID } from 'node:crypto';
import {
  createTestDatabase,
  testAppUrl,
  testDatabaseUrl,
  withDatabase,
  type TestDatabase,
} from '@openeduro/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { StudentBrand } from '@openeduro/email';
import { createAuth, migrateAuth, type Auth, type EmailMessage } from '../src/index';

// PLAN 2.3a (ADR 0028): students are members of a platform with the role `student`; they sign in on the platform's
// address with a link from their email or a password, and never reach the panel's organization endpoints.

const APP = 'http://localhost:3000';
const DOMAIN = 'localhost:3000';
const PASSWORD = 'Correct horse 42';
const outbox: EmailMessage[] = [];
/** The brand the app would give each platform (ADR 0036); a platform in `failingBrand` makes the lookup throw. */
const brands = new Map<string, Omit<StudentBrand, 'platform'>>();
const failingBrand = new Set<string>();

let db: TestDatabase;
let auth: Auth;
let ip = 0;

/** A request to `origin`. Like Next.js on a server, its URL has the server's own address; the visitor's is in Host. */
function call(origin: string, path: string, body?: unknown, cookie?: string): Promise<Response> {
  ip += 1;
  return auth.handler(
    new Request(`http://localhost:8080/api/auth${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      redirect: 'manual',
      headers: {
        'content-type': 'application/json',
        host: new URL(origin).host,
        origin,
        'x-forwarded-for': `10.9.${(ip >> 8) & 255}.${ip & 255}`,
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

const mailsTo = (email: string) => outbox.filter((message) => message.to === email);
const linkIn = (message: EmailMessage | undefined) =>
  message?.text.match(/https?:\/\/\S+/)?.[0] ?? '';
/** The path and query of an emailed auth link, to call it like the browser does. */
const authPath = (link: string) => {
  const url = new URL(link);
  return `${url.pathname.replace('/api/auth', '')}${url.search}`;
};

/** Waits for emails to `email`: they are sent after the answer, on a busy machine well after it. */
const arrived = (email: string, count = 1) =>
  vi.waitFor(() => expect(mailsTo(email).length).toBeGreaterThanOrEqual(count), {
    timeout: 10_000,
    interval: 20,
  });
/** Gives an email that must not come a moment to come. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 100));

/** A creator with a platform at `<slug>.localhost:3000`. */
async function platform(): Promise<{
  id: string;
  slug: string;
  origin: string;
  ownerEmail: string;
}> {
  const ownerEmail = `owner-${randomUUID()}@example.com`;
  const { user } = await auth.api.signUpEmail({
    body: { name: 'Anna Kowalska', email: ownerEmail, password: PASSWORD },
  });
  const ctx = await auth.$context;
  await ctx.internalAdapter.updateUser(user.id, { emailVerified: true });
  const slug = `s${randomUUID().slice(0, 8)}`;
  const organization = await auth.api.createOrganization({
    body: { name: 'Akademia Anny', slug, userId: user.id },
  });
  return { id: organization?.id ?? '', slug, origin: `http://${slug}.${DOMAIN}`, ownerEmail };
}

beforeAll(async () => {
  db = await createTestDatabase({ entities: [] });
  await migrateAuth({ adminUrl: withDatabase(testDatabaseUrl(), db.dbName) });
  auth = createAuth({
    databaseUrl: withDatabase(testAppUrl(), db.dbName),
    baseURL: APP,
    platformDomain: DOMAIN,
    secret: 'test-secret-that-is-at-least-32-characters-long',
    email: { send: async (message) => void outbox.push(message) },
    // Several platforms in one installation, as a hosted edition has.
    organizationPolicy: () => true,
    studentBrand: async (organizationId) => {
      if (failingBrand.has(organizationId)) throw new Error('brand lookup failed');
      return brands.get(organizationId) ?? null;
    },
  });
});

afterAll(async () => {
  await auth?.close();
  await db?.drop();
});

describe('the platform of an address', () => {
  it('finds a platform by its address under the platform domain, and nothing for unknown or malformed hosts', async () => {
    const anna = await platform();

    expect(await auth.platformOfHost(`${anna.slug}.${DOMAIN}`)).toEqual({
      id: anna.id,
      name: 'Akademia Anny',
      slug: anna.slug,
    });
    for (const host of [
      `unknown-${randomUUID().slice(0, 6)}.${DOMAIN}`,
      `a.${anna.slug}.${DOMAIN}`,
      `${anna.slug}.example.com`,
      `${anna.slug.toUpperCase()}_.${DOMAIN}`,
      '',
    ]) {
      expect(await auth.platformOfHost(host), host).toBeNull();
    }
  });

  it("serves the installation's only platform on the app's own address, and none when there are several", async () => {
    await platform();
    // This installation has several platforms by now.
    expect(await auth.platformOfHost(DOMAIN)).toBeNull();
  });
});

describe('students of a platform', () => {
  it('adds a new person as a student, and an existing account as a student without changing other roles', async () => {
    const anna = await platform();
    const email = `student-${randomUUID()}@example.com`;

    const added = await auth.ensureStudent(anna.id, email);
    const again = await auth.ensureStudent(anna.id, email.toUpperCase());
    const owner = await auth.ensureStudent(anna.id, anna.ownerEmail);

    expect(added.created).toBe(true);
    expect(added.joined).toBe(true);
    expect(again).toEqual({ userId: added.userId, created: false, joined: false });
    expect(owner.joined).toBe(false);
    expect(await auth.memberRole(anna.id, added.userId)).toBe('student');
    expect(owner.created).toBe(false);
    expect(await auth.memberRole(anna.id, owner.userId)).toBe('owner');
  });

  it("lists the platform's people by id or by a search of name and email, never another platform's", async () => {
    const anna = await platform();
    const bob = await platform();
    const email = `julia-${randomUUID()}@example.com`;
    const julia = await auth.ensureStudent(anna.id, email);
    await auth.ensureStudent(bob.id, `other-${randomUUID()}@example.com`);

    expect(await auth.studentsOf(anna.id, { userIds: [julia.userId] })).toEqual([
      { userId: julia.userId, name: email.split('@')[0], email },
    ]);
    expect((await auth.studentsOf(anna.id, { query: 'JULIA-' })).map((s) => s.userId)).toEqual([
      julia.userId,
    ]);
    expect(await auth.studentsOf(bob.id, { userIds: [julia.userId] })).toEqual([]);
    expect(await auth.studentsOf(anna.id, { query: '%' })).toEqual([]);
  });

  it('gives a new account the name typed for it, and never renames an existing one (ADR 0038)', async () => {
    const [anna, bob] = [await platform(), await platform()];
    const email = `lucja-${randomUUID()}@example.com`;
    const nameOf = async (id: string, userId: string) => (await auth.studentOf(id, userId))?.name;

    const { userId } = await auth.ensureStudent(anna.id, email, { name: ' Łucja Żak ' });
    const again = await auth.ensureStudent(bob.id, email, { name: 'Ktoś Inny' });

    expect(again).toEqual({ userId, created: false, joined: true });
    expect(await nameOf(anna.id, userId)).toBe('Łucja Żak');
    expect(await nameOf(bob.id, userId)).toBe('Łucja Żak');
  });

  it('names an account made from an email alone, and keeps a name it already has', async () => {
    const anna = await platform();
    const email = `zoja-${randomUUID()}@example.com`;
    const nameOf = async (userId: string) => (await auth.studentOf(anna.id, userId))?.name;
    const { userId } = await auth.ensureStudent(anna.id, email);
    const other = await auth.ensureStudent(anna.id, `other-${randomUUID()}@example.com`);
    const otherName = await nameOf(other.userId);

    await auth.nameNewStudent(userId, 'Z');
    expect(await nameOf(userId)).toBe(email.split('@')[0]);
    // The checkout takes longer names than an account.
    await auth.nameNewStudent(userId, ` Zoja ${'Z'.repeat(100)} `);
    expect(await nameOf(userId)).toBe(`Zoja ${'Z'.repeat(75)}`);
    await auth.nameNewStudent(userId, 'Ktoś Inny');
    expect(await nameOf(userId)).toBe(`Zoja ${'Z'.repeat(75)}`);
    expect(await nameOf(other.userId)).toBe(otherName);

    // Someone who registered chose their name, whatever it is; and a failure is no reason to stop.
    const { user } = await auth.api.signUpEmail({
      body: { name: 'anna', email: 'anna@name.example.com', password: 'Correct horse 42' },
    });
    await auth.ensureStudent(anna.id, user.email);
    await auth.nameNewStudent(user.id, 'Ktoś Inny');
    expect(await nameOf(user.id)).toBe('anna');
    await expect(auth.nameNewStudent('nie-uuid', 'Ktoś Inny')).resolves.toBeUndefined();
  });

  it('answers one student of the platform, never its team or another platform (ADR 0038)', async () => {
    const [anna, bob] = [await platform(), await platform()];
    const email = `ewa-${randomUUID()}@example.com`;
    const { userId } = await auth.ensureStudent(anna.id, email);
    const owner = await auth.ensureStudent(anna.id, anna.ownerEmail);

    expect(await auth.studentOf(anna.id, userId)).toEqual({
      userId,
      email,
      name: email.split('@')[0],
      joinedAt: expect.any(Date),
    });
    expect(await auth.studentOf(anna.id, owner.userId)).toBeNull();
    expect(await auth.studentOf(bob.id, userId)).toBeNull();
    expect(await auth.studentOf(anna.id, 'nie-uuid')).toBeNull();
  });

  it('pages the students, newest first, by text, tags found elsewhere and activity (ADR 0038)', async () => {
    const anna = await platform();
    const ids: string[] = [];
    for (const name of ['Ola Lis', 'Jan Kos', 'Ewa Bąk']) {
      const email = `p-${randomUUID()}@example.com`;
      ids.push((await auth.ensureStudent(anna.id, email, { name })).userId);
    }
    const [ola, jan, ewa] = ids;
    const page = async (filter: Partial<Parameters<typeof auth.studentPage>[1]> = {}) => {
      const found = await auth.studentPage(anna.id, { page: 1, pageSize: 10, ...filter });
      return { total: found.total, ids: found.students.map((student) => student.userId) };
    };

    expect(await page()).toEqual({ total: 3, ids: [ewa, jan, ola] });
    expect(await page({ page: 2, pageSize: 2 })).toEqual({ total: 3, ids: [ola] });
    expect(await page({ page: 9 })).toEqual({ total: 3, ids: [] });
    expect(await page({ query: 'jan k' })).toEqual({ total: 1, ids: [jan] });
    expect(await page({ query: 'jan', orUserIds: [ola ?? ''] })).toEqual({
      total: 2,
      ids: [jan, ola],
    });
    expect(await page({ query: '%' })).toEqual({ total: 0, ids: [] });
    expect(await page({ onlyUserIds: [ola ?? ''] })).toEqual({ total: 1, ids: [ola] });
    expect(await page({ onlyUserIds: [] })).toEqual({ total: 0, ids: [] });
    expect(await page({ exceptUserIds: [ola ?? ''] })).toEqual({ total: 2, ids: [ewa, jan] });
  });

  it("keeps students away from the organization's endpoints, which list members and their emails", async () => {
    const anna = await platform();
    const email = `student-${randomUUID()}@example.com`;
    const { userId } = await auth.ensureStudent(anna.id, email);
    const ctx = await auth.$context;
    const hash = await ctx.password.hash(PASSWORD);
    await ctx.internalAdapter.linkAccount({
      userId,
      providerId: 'credential',
      accountId: userId,
      password: hash,
    });
    await ctx.internalAdapter.updateUser(userId, { emailVerified: true });
    const cookie = cookieOf(
      await call(anna.origin, '/sign-in/email', { email, password: PASSWORD }),
    );

    for (const path of [
      '/organization/get-full-organization',
      '/organization/list-members',
      // The platform named by its address next to an id it does not belong to.
      `/organization/list-members?organizationId=${randomUUID()}&organizationSlug=${anna.slug}`,
      `/organization/get-full-organization?organizationSlug=${anna.slug}`,
      `/organization/list-invitations?organizationId=${anna.id}`,
    ]) {
      expect((await call(anna.origin, path, undefined, cookie)).status, path).toBe(403);
    }
  });

  it('keeps someone who runs one platform out of the member lists of another where they only learn', async () => {
    const own = await platform();
    const other = await platform();
    await auth.ensureStudent(other.id, own.ownerEmail);
    const cookie = cookieOf(
      await call(APP, '/sign-in/email', { email: own.ownerEmail, password: PASSWORD }),
    );

    expect((await call(APP, '/organization/list-members', undefined, cookie)).status).toBe(200);
    for (const path of [
      `/organization/list-members?organizationSlug=${other.slug}`,
      `/organization/get-full-organization?organizationId=${other.id}`,
    ]) {
      expect((await call(APP, path, undefined, cookie)).status, path).toBe(403);
    }
  });

  it("refuses a change sent from another platform's address (cross-platform request forgery)", async () => {
    const anna = await platform();
    const bob = await platform();
    const email = `student-${randomUUID()}@example.com`;
    const { userId } = await auth.ensureStudent(anna.id, email);
    const ctx = await auth.$context;
    await ctx.internalAdapter.linkAccount({
      userId,
      providerId: 'credential',
      accountId: userId,
      password: await ctx.password.hash(PASSWORD),
    });
    await ctx.internalAdapter.updateUser(userId, { emailVerified: true });
    const cookie = cookieOf(
      await call(anna.origin, '/sign-in/email', { email, password: PASSWORD }),
    );

    const forged = await auth.handler(
      new Request(`${anna.origin}/api/auth/update-user`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: bob.origin, cookie },
        body: JSON.stringify({ name: 'Zmienione' }),
      }),
    );

    expect(forged.status).toBe(403);
    expect((await ctx.internalAdapter.findUserById(userId))?.name).not.toBe('Zmienione');
  });

  it('refuses an address that is not a single valid email', async () => {
    const anna = await platform();
    for (const email of ['a@x.com,victim@y.com', 'not-an-email', 'a b@x.com', '<a@x.com>']) {
      await expect(auth.ensureStudent(anna.id, email), email).rejects.toThrow(/email/i);
    }
  });
});

describe("a student's sign-in link (mockups StudentLogin, EmailLoginLink)", () => {
  it("emails a one-time link on the platform's address, valid 15 minutes, that signs the student in there", async () => {
    const anna = await platform();
    const email = `student-${randomUUID()}@example.com`;
    await auth.ensureStudent(anna.id, email);

    const sent = await call(anna.origin, '/sign-in/magic-link', { email, callbackURL: '/learn' });
    await arrived(email);

    expect(sent.status).toBe(200);
    const [message] = mailsTo(email);
    expect(message?.fromName).toBe('Akademia Anny');
    expect(message?.subject).toBe('Twój link do logowania');
    expect(message?.text).toContain('15 minut');
    const link = linkIn(message);
    expect(new URL(link).origin).toBe(anna.origin);
    const ctx = await auth.$context;
    // Stored hashed: the token in the email is not what the database holds.
    expect(
      await ctx.internalAdapter.findVerificationValue(
        new URL(link).searchParams.get('token') ?? '',
      ),
    ).toBeNull();

    const opened = await call(anna.origin, authPath(link));
    expect(opened.status).toBe(302);
    expect(opened.headers.get('location')).toBe(`${anna.origin}/learn`);
    const session = await call(anna.origin, '/get-session', undefined, cookieOf(opened));
    expect(((await session.json()) as { user: { email: string } }).user.email).toBe(email);

    const reused = await call(anna.origin, authPath(link));
    expect(cookieOf(reused)).not.toContain('session_token=');
  });

  it('sends nothing to a creator, an account with two-step verification, a stranger or another platform', async () => {
    const anna = await platform();
    const bob = await platform();
    const twoFactor = `student-${randomUUID()}@example.com`;
    const elsewhere = `student-${randomUUID()}@example.com`;
    const { userId } = await auth.ensureStudent(anna.id, twoFactor);
    await auth.ensureStudent(bob.id, elsewhere);
    const ctx = await auth.$context;
    await ctx.internalAdapter.updateUser(userId, { twoFactorEnabled: true });
    const stranger = `nobody-${randomUUID()}@example.com`;
    const people = [anna.ownerEmail, twoFactor, stranger, elsewhere];
    // The owner already has the email of their sign-up.
    const before = new Map(people.map((email) => [email, mailsTo(email).length]));

    for (const email of people) {
      const answer = await call(anna.origin, '/sign-in/magic-link', {
        email,
        callbackURL: '/learn',
      });
      // The same answer for everyone: whether an address has an account is not told.
      expect(answer.status, email).toBe(200);
    }
    await settle();

    for (const email of people) expect(mailsTo(email).length, email).toBe(before.get(email));
  });

  it('signs nobody in with a link once two-step verification or another role came after it was sent (ADR 0016)', async () => {
    const anna = await platform();
    const later2fa = `student-${randomUUID()}@example.com`;
    const laterAdmin = `student-${randomUUID()}@example.com`;
    const first = await auth.ensureStudent(anna.id, later2fa);
    const second = await auth.ensureStudent(anna.id, laterAdmin);
    for (const email of [later2fa, laterAdmin]) {
      await call(anna.origin, '/sign-in/magic-link', { email, callbackURL: '/learn' });
    }
    await arrived(later2fa);
    await arrived(laterAdmin);
    const ctx = await auth.$context;
    await ctx.internalAdapter.updateUser(first.userId, { twoFactorEnabled: true });
    const other = await platform();
    await ctx.adapter.create({
      model: 'member',
      data: {
        organizationId: other.id,
        userId: second.userId,
        role: 'admin',
        createdAt: new Date(),
      },
    });

    for (const email of [later2fa, laterAdmin]) {
      const opened = await call(anna.origin, authPath(linkIn(mailsTo(email).at(-1))));
      expect(cookieOf(opened), email).not.toContain('session_token=');
    }
  });

  it('sends at most three links to one address in 15 minutes, so nobody can flood a mailbox', async () => {
    const anna = await platform();
    const email = `student-${randomUUID()}@example.com`;
    await auth.ensureStudent(anna.id, email);

    for (let attempt = 0; attempt < 5; attempt += 1) {
      await call(anna.origin, '/sign-in/magic-link', { email, callbackURL: '/learn' });
    }
    await arrived(email, 3);
    await settle();

    expect(mailsTo(email)).toHaveLength(3);
  });

  it('keeps the limit when requests for one address arrive at the same time', async () => {
    const anna = await platform();
    const email = `student-${randomUUID()}@example.com`;
    await auth.ensureStudent(anna.id, email);

    await Promise.all(
      Array.from({ length: 8 }, () =>
        call(anna.origin, '/sign-in/magic-link', { email, callbackURL: '/learn' }),
      ),
    );
    await arrived(email, 3);
    await settle();

    expect(mailsTo(email)).toHaveLength(3);
  });

  it('refuses a link that would send the student to another address after signing in', async () => {
    const anna = await platform();
    const email = `student-${randomUUID()}@example.com`;
    await auth.ensureStudent(anna.id, email);

    for (const callbackURL of ['https://evil.example/learn', `http://other.${DOMAIN}/learn`, APP]) {
      const answer = await call(anna.origin, '/sign-in/magic-link', { email, callbackURL });
      expect(answer.status, callbackURL).toBe(403);
    }
    const own = await call(anna.origin, '/sign-in/magic-link', {
      email,
      callbackURL: `${anna.origin}/learn`,
    });
    expect(own.status).toBe(200);
  });
});

describe("a student's welcome email (mockup EmailWelcome)", () => {
  it('names the course and the access, and signs the student in on the platform with its link', async () => {
    const anna = await platform();
    const email = `student-${randomUUID()}@example.com`;
    const { userId } = await auth.ensureStudent(anna.id, email);

    await auth.sendStudentWelcome({
      organizationId: anna.id,
      userId,
      courseTitle: 'Pewność siebie w pracy',
      accessUntil: null,
    });
    await auth.sendStudentWelcome({
      organizationId: anna.id,
      userId,
      courseTitle: 'Mini-kurs',
      accessUntil: new Date('2027-03-31T12:00:00Z'),
      timeZone: 'Europe/Warsaw',
    });

    const [lifetime, dated] = mailsTo(email);
    expect(lifetime?.subject).toBe('Masz dostęp: Pewność siebie w pracy');
    expect(lifetime?.fromName).toBe('Akademia Anny');
    expect(lifetime?.text).toContain('bez limitu czasu');
    expect(new URL(linkIn(lifetime)).origin).toBe(anna.origin);
    // A used or expired welcome link lands on the sign-in page with its error.
    expect(new URL(linkIn(lifetime)).searchParams.get('errorCallbackURL')).toBe('/learn/login');
    expect(dated?.text).toContain('31.03.2027');
    expect((await call(anna.origin, authPath(linkIn(lifetime)))).status).toBe(302);
  });

  it('welcomes a creator added to their own course with a link to the sign-in page instead', async () => {
    const anna = await platform();
    const { userId } = await auth.ensureStudent(anna.id, anna.ownerEmail);

    await auth.sendStudentWelcome({
      organizationId: anna.id,
      userId,
      courseTitle: 'Kurs',
      accessUntil: null,
    });

    expect(linkIn(mailsTo(anna.ownerEmail).at(-1))).toBe(`${anna.origin}/learn/login`);
  });
});

describe("a student's email confirmation", () => {
  it("is sent in the platform's name when a student signs in with a password before confirming", async () => {
    const anna = await platform();
    const email = `student-${randomUUID()}@example.com`;
    const { userId } = await auth.ensureStudent(anna.id, email);
    const ctx = await auth.$context;
    await ctx.internalAdapter.linkAccount({
      userId,
      providerId: 'credential',
      accountId: userId,
      password: await ctx.password.hash(PASSWORD),
    });

    await call(anna.origin, '/sign-in/email', { email, password: PASSWORD });
    await arrived(email);

    const message = mailsTo(email).at(-1);
    expect(message?.fromName).toBe('Akademia Anny');
    expect(message?.text).toContain('Akademia Anny');
    expect(message?.text).not.toContain('OpenEduro');
    expect(new URL(linkIn(message)).origin).toBe(anna.origin);
  });
});

describe("a student's new password", () => {
  it("is set through a link on the platform's address, in an email with the platform's name", async () => {
    const anna = await platform();
    const email = `student-${randomUUID()}@example.com`;
    await auth.ensureStudent(anna.id, email);

    await call(anna.origin, '/request-password-reset', {
      email,
      redirectTo: '/learn/new-password',
    });
    await arrived(email);

    const message = mailsTo(email).at(-1);
    expect(message?.fromName).toBe('Akademia Anny');
    expect(message?.text).toContain('Akademia Anny');
    expect(message?.text).not.toContain('OpenEduro');
    expect(new URL(linkIn(message)).origin).toBe(anna.origin);
  });

  it("is not in the platform's name for its owner, who has an account in OpenEduro", async () => {
    const anna = await platform();
    for (const [index, address] of [APP, anna.origin].entries()) {
      await call(address, '/request-password-reset', {
        email: anna.ownerEmail,
        redirectTo: '/new-password',
      });
      await arrived(anna.ownerEmail, index + 1);

      const message = mailsTo(anna.ownerEmail).at(-1);
      expect(message?.fromName, address).toBeUndefined();
      expect(message?.text, address).toContain('konta w OpenEduro');
    }
  });
});

describe("student emails in the platform's brand (ADR 0036)", () => {
  const SELLER = {
    name: 'Anna Kowalska',
    street: 'ul. Przykładowa 1',
    postalCode: '00-001',
    city: 'Warszawa',
  };

  it("sends the sign-in link as HTML in the brand the app gives for the platform, with the seller's footer", async () => {
    const anna = await platform();
    brands.set(anna.id, { color: '#0F766E', seller: SELLER });
    const email = `student-${randomUUID()}@example.com`;
    await auth.ensureStudent(anna.id, email);

    await call(anna.origin, '/sign-in/magic-link', { email, callbackURL: '/learn' });
    await arrived(email);

    const [message] = mailsTo(email);
    expect(message?.html).toContain('background:#0F766E;color:#FFFFFF');
    expect(message?.html).toContain(
      'Anna Kowalska · Akademia Anny · ul. Przykładowa 1, 00-001 Warszawa',
    );
    expect(new URL(linkIn(message)).origin).toBe(anna.origin);
  });

  it('falls back to the default accent and the platform alone when the app has no brand or its lookup fails', async () => {
    const plain = await platform();
    const broken = await platform();
    failingBrand.add(broken.id);
    const one = `student-${randomUUID()}@example.com`;
    const two = `student-${randomUUID()}@example.com`;
    await auth.ensureStudent(plain.id, one);
    await auth.ensureStudent(broken.id, two);

    await call(plain.origin, '/sign-in/magic-link', { email: one, callbackURL: '/learn' });
    await call(broken.origin, '/sign-in/magic-link', { email: two, callbackURL: '/learn' });
    await arrived(one);
    await arrived(two);

    for (const message of [mailsTo(one)[0], mailsTo(two)[0]]) {
      expect(message?.html).toContain('background:#C2410C;color:#FFFFFF');
      expect(message?.text).toContain('--\nAkademia Anny\nWiadomość transakcyjna');
    }
  });

  it('welcomes in the brand the job passes, without asking the app again', async () => {
    const anna = await platform();
    failingBrand.add(anna.id);
    const email = `student-${randomUUID()}@example.com`;
    const { userId } = await auth.ensureStudent(anna.id, email);

    await auth.sendStudentWelcome({
      organizationId: anna.id,
      userId,
      courseTitle: 'Pewność siebie w pracy',
      accessUntil: null,
      brand: { color: '#0F766E', seller: SELLER },
    });

    const [welcome] = mailsTo(email);
    expect(welcome?.subject).toBe('Masz dostęp: Pewność siebie w pracy');
    expect(welcome?.html).toContain('<strong>Pewność siebie w pracy</strong>');
    expect(welcome?.html).toContain('background:#0F766E;color:#FFFFFF');
    expect(new URL(linkIn(welcome)).origin).toBe(anna.origin);
  });

  it("sends any email built for a student: their language and address, the platform's brand and student area", async () => {
    const anna = await platform();
    const email = `student-${randomUUID()}@example.com`;
    const { userId } = await auth.ensureStudent(anna.id, email);
    const seen: unknown[] = [];

    const sent = await auth.sendToStudent({
      organizationId: anna.id,
      userId,
      brand: { color: '#0F766E', seller: SELLER },
      build: (recipient) => {
        seen.push(recipient);
        return {
          to: recipient.to,
          subject: 'Test',
          text: recipient.origin,
          fromName: recipient.brand.platform,
        };
      },
    });
    const gone = await auth.sendToStudent({
      organizationId: anna.id,
      userId: randomUUID(),
      build: () => {
        throw new Error('never built');
      },
    });

    expect(sent).toBe(true);
    expect(gone).toBe(false);
    expect(seen).toEqual([
      {
        locale: 'pl',
        to: email,
        name: expect.any(String),
        origin: anna.origin,
        brand: { platform: 'Akademia Anny', color: '#0F766E', seller: SELLER },
      },
    ]);
    expect(mailsTo(email).at(-1)?.text).toBe(anna.origin);
  });

  it("never sends one platform's email to a person who is not on that platform", async () => {
    const anna = await platform();
    const other = await platform();
    const { userId } = await auth.ensureStudent(other.id, `student-${randomUUID()}@example.com`);

    const sent = await auth.sendToStudent({
      organizationId: anna.id,
      userId,
      build: () => {
        throw new Error('never built');
      },
    });

    expect(sent).toBe(false);
  });

  it("sends the password reset and the address verification of a student in the platform's brand", async () => {
    const anna = await platform();
    brands.set(anna.id, { color: '#0F766E', seller: null });
    const email = `student-${randomUUID()}@example.com`;
    await auth.ensureStudent(anna.id, email);

    await call(anna.origin, '/request-password-reset', {
      email,
      redirectTo: '/learn/new-password',
    });
    await arrived(email);

    const reset = mailsTo(email).find((message) => message.subject === 'Ustaw nowe hasło');
    expect(reset?.html).toContain('background:#0F766E;color:#FFFFFF');
    expect(reset?.fromName).toBe('Akademia Anny');
  });
});

describe("the student's account on the platform's address (ADR 0041)", () => {
  it('changes the address with emails in the name of the platform, and knows who has a password', async () => {
    const anna = await platform();
    const email = `ola-${randomUUID()}@example.com`;
    const newEmail = `nowa-${randomUUID()}@example.com`;
    const { userId } = await auth.ensureStudent(anna.id, email, { name: 'Ola Lis' });
    await call(anna.origin, '/sign-in/magic-link', { email, callbackURL: '/learn' });
    await arrived(email);
    const cookie = cookieOf(await call(anna.origin, authPath(linkIn(mailsTo(email).at(-1)))));

    expect(await auth.hasPassword(userId)).toBe(false);
    await auth.api.setPassword({
      headers: new Headers({ cookie }),
      body: { newPassword: PASSWORD },
    });
    expect(await auth.hasPassword(userId)).toBe(true);

    const answer = await call(
      anna.origin,
      '/change-email',
      { newEmail, callbackURL: '/learn/account' },
      cookie,
    );
    await settle();

    expect(answer.status).toBe(200);
    for (const message of [mailsTo(newEmail).at(-1), mailsTo(email).at(-1)]) {
      expect(message).toMatchObject({ fromName: 'Akademia Anny' });
      expect(message?.text).not.toContain('OpenEduro');
    }
    expect(linkIn(mailsTo(newEmail).at(-1))).toContain(anna.origin);
    await call(anna.origin, authPath(linkIn(mailsTo(newEmail).at(-1))), undefined, cookie);
    expect(await auth.studentOf(anna.id, userId)).toMatchObject({ email: newEmail });
  });
});

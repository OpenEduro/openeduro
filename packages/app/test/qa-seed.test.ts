import { createAuth, DEMO, type Auth } from '@openeduro/auth';
import { listComments } from '@openeduro/comments';
import { listCoupons } from '@openeduro/coupons';
import { listCourses } from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import { courseProgress, studentCourses } from '@openeduro/enrolments';
import { testStorage } from '@openeduro/files/testing';
import { getSeller } from '@openeduro/organization';
import { listPages } from '@openeduro/pages';
import { createRegistry, usageGate, type EventBus, type TenantContext } from '@openeduro/platform';
import { hasProductAccess, listProducts, productSale } from '@openeduro/products';
import { testAppUrl, withDatabase } from '@openeduro/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { installedModules } from '../src/installed';
import { QA, seedQa, type QaSeedResult } from '../src/qa-seed';
import { createPlatformTestDatabase, type PlatformTestDatabase } from './harness';

// `pnpm db:seed:qa`: the data the manual test cases start from (docs/test-cases/regression.md). Seeding twice gives
// the same data, and everything the document names exists.

const BASE_URL = 'http://localhost:3000';
let db: PlatformTestDatabase;
let auth: Auth;
let first: QaSeedResult;
let second: QaSeedResult;

/** Enrolment emits only a welcome job, which the seed turns off: nothing needs queueing here. */
const quietBus: EventBus = { emit: () => Promise.resolve(), close: () => Promise.resolve() };

beforeAll(async () => {
  db = await createPlatformTestDatabase(installedModules);
  auth = createAuth({
    databaseUrl: withDatabase(testAppUrl(), db.dbName),
    baseURL: BASE_URL,
    platformDomain: 'localhost:3000',
    secret: 'test-secret-that-is-at-least-32-characters-long',
    email: { send: () => Promise.resolve() },
    // Studio Bartka is a second platform, as the CLI allows (docs/test-cases/regression.md).
    organizationPolicy: () => true,
  });
  const services = {
    auth,
    orm: db.orm,
    events: quietBus,
    storage: testStorage(),
    usage: usageGate(createRegistry([])),
  };
  first = await seedQa(services);
  second = await seedQa(services);
}, 120_000);

afterAll(async () => {
  await auth?.close();
  await db?.drop();
});

const inTenant = <T>(tenantId: string, work: (ctx: TenantContext) => Promise<T>) =>
  withTenant(db.orm, tenantId, (em) => work({ em, tenantId }));

async function userId(email: string): Promise<string> {
  const ctx = await auth.$context;
  const found = await ctx.internalAdapter.findUserByEmail(email);
  if (!found) throw new Error(`No user ${email}`);
  return found.user.id;
}

/** Each sign-in from its own address: Better Auth limits sign-ins per address. */
function signIn(email: string, password: string, ip: string): Promise<Response> {
  return auth.handler(
    new Request(`${BASE_URL}/api/auth/sign-in/email`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: BASE_URL,
        'x-forwarded-for': ip,
      },
      body: JSON.stringify({ email, password }),
    }),
  );
}

describe('QA seed (pnpm db:seed:qa)', () => {
  it('creates its data once: a second run finds it and adds nothing', async () => {
    expect(first.created).toBe(true);
    expect(second).toEqual({ ...first, created: false });
    expect(first.tenants.akademia).not.toBe(first.tenants.studio);
  });

  it('gives Akademia Anny every course state the test cases need', async () => {
    const { courses } = await inTenant(first.tenants.akademia, (ctx) =>
      listCourses(ctx, { page: 1, pageSize: 50 }),
    );
    expect(courses).toHaveLength(QA.courses.length);
    for (const expected of QA.courses) {
      const course = courses.find((row) => row.slug === expected.slug);
      expect(course, expected.slug).toMatchObject({
        title: expected.title,
        status: expected.status,
        visibility: expected.visibility,
      });
      expect(course?.price?.amount ?? null).toBe(expected.price?.amount ?? null);
    }
  });

  it('gives products of each kind and sale state', async () => {
    const { products } = await inTenant(first.tenants.akademia, (ctx) =>
      listProducts(ctx, { page: 1, pageSize: 50 }),
    );
    expect(products.map((row) => row.slug).sort()).toEqual(
      QA.products.map((product) => product.slug).sort(),
    );
    const ended = products.find((row) => row.slug === 'kalendarz-2026');
    const sale = await inTenant(first.tenants.akademia, (ctx) => productSale(ctx, ended?.id ?? ''));
    expect(sale?.forSale ?? false).toBe(false);

    // ADR 0035: a running promo with a cover, and an archived product.
    const promo = products.find((row) => row.slug === 'warsztat-promocja');
    const promoSale = await inTenant(first.tenants.akademia, (ctx) =>
      productSale(ctx, promo?.id ?? ''),
    );
    expect(promoSale?.price).toMatchObject({ amount: 5_900, compareAt: 9_900 });
    expect(promo?.coverFileId).not.toBeNull();
    const archived = products.find((row) => row.slug === 'poradnik-archiwum');
    expect(archived?.archivedAt).not.toBeNull();
  });

  it('gives every coupon of the test cases, in its tab', async () => {
    const { coupons } = await inTenant(first.tenants.akademia, (ctx) =>
      listCoupons(ctx, { pageSize: 100 }),
    );
    expect(Object.fromEntries(coupons.map((coupon) => [coupon.code, coupon.status]))).toEqual(
      Object.fromEntries(QA.coupons.map((coupon) => [coupon.code, coupon.status])),
    );
  });

  it('gives Tomasz progress and a comment, Ola her e-book, Jan nothing', async () => {
    const tomasz = await userId(DEMO.student.email);
    const jan = await userId('jan@example.com');
    const ola = await userId('ola@example.com');
    await inTenant(first.tenants.akademia, async (ctx) => {
      const { courses } = await listCourses(ctx, { page: 1, pageSize: 50 });
      const habits = courses.find((row) => row.slug === 'nawyki-w-30-dni');
      const progress = await courseProgress(ctx, {
        userId: tomasz,
        courseId: habits?.id ?? '',
        timeZone: 'Europe/Warsaw',
      });
      expect(progress.completedCount).toBe(2);
      expect(await studentCourses(ctx, tomasz)).toHaveLength(2);
      expect(await studentCourses(ctx, jan)).toHaveLength(0);
      const firstLesson = progress.lessons[0]?.lessonId ?? '';
      expect((await listComments(ctx, firstLesson, { limit: 10 })).total).toBe(1);

      const { products } = await listProducts(ctx, { page: 1, pageSize: 50 });
      const ebook = products.find((row) => row.slug === 'ebook-nawyki');
      expect(await hasProductAccess(ctx, ebook?.id ?? '', ola)).toBe(true);
    });
  });

  it('gives a published home page, a draft sales page and invoice data', async () => {
    await inTenant(first.tenants.akademia, async (ctx) => {
      const { pages } = await listPages(ctx, { page: 1, pageSize: 50 });
      expect(pages.map((page) => [page.path, page.status]).sort()).toEqual([
        ['/', 'published'],
        ['/nawyki', 'draft'],
      ]);
      expect(await getSeller(ctx)).toMatchObject({ kind: 'sole_trader', taxId: '1234563218' });
    });
  });

  it('gives a second platform with its own course and student, unseen from the first', async () => {
    const karolina = await userId('karolina@example.com');
    const studio = await inTenant(first.tenants.studio, (ctx) =>
      listCourses(ctx, { page: 1, pageSize: 50 }),
    );
    expect(studio.courses.map((row) => row.slug)).toEqual(['kurs-bartka']);
    expect(
      await inTenant(first.tenants.studio, (ctx) => studentCourses(ctx, karolina)),
    ).toHaveLength(1);
    expect(
      await inTenant(first.tenants.akademia, (ctx) => studentCourses(ctx, karolina)),
    ).toHaveLength(0);
  });

  it('lets every listed account sign in with the published password', async () => {
    for (const [index, account] of QA.accounts.entries()) {
      expect(
        (await signIn(account.email, QA.password, `10.0.1.${index + 1}`)).status,
        account.email,
      ).toBe(200);
    }
  });
});

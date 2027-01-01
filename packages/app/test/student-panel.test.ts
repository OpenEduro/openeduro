import { randomBytes, randomUUID } from 'node:crypto';
import { createAuth, type Auth } from '@openeduro/auth';
import { consentsModule, recordConsents, withdrawMarketing } from '@openeduro/consents';
import { bookingModule } from '@openeduro/booking';
import {
  addLesson,
  addModule,
  coursesModule,
  createCourse,
  updateCourseSettings,
} from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import {
  enrolmentsModule,
  hasCourseAccess,
  recordActivity,
  studentEnrolled,
} from '@openeduro/enrolments';
import { filesModule } from '@openeduro/files';
import { testStorage } from '@openeduro/files/testing';
import { organizationModule } from '@openeduro/organization';
import {
  PaymentCharge,
  PaymentOrder,
  PaymentOrderItem,
  paymentsModule,
  type PaymentDeps,
} from '@openeduro/payments';
import { fakeStripe } from '@openeduro/payments/testing';
import {
  createRegistry,
  createSecretBox,
  usageGate,
  type EmitOptions,
  type EventBus,
  type TenantContext,
} from '@openeduro/platform';
import {
  createProduct,
  hasProductAccess,
  productAccessGranted,
  productsModule,
  setBundleItems,
  productSale,
} from '@openeduro/products';
import {
  importRefusals,
  importStatus,
  saveStudentProfile,
  startImport,
  studentImportQueued,
  studentProfiles,
  studentsModule,
} from '@openeduro/students';
import { testAppUrl, withDatabase } from '@openeduro/testing';
import { videoModule, type VideoDeps } from '@openeduro/video';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { endStudentAccess, grantStudentAccess } from '../src/student-access';
import { studentImportModule } from '../src/student-import';
import {
  addStudent,
  findStudents,
  studentList,
  studentView,
  type StudentTab,
} from '../src/student-panel';
import { createPlatformTestDatabase, type PlatformTestDatabase } from './harness';

// ADR 0038: the students screens and the import, composed over the accounts and the modules.

let db: PlatformTestDatabase;
let auth: Auth;
let emitted: { name: string; payload: unknown; options?: EmitOptions }[] = [];
const usage = usageGate(createRegistry([]));
const deps: PaymentDeps = {
  gateway: fakeStripe(),
  box: createSecretBox(randomBytes(32)),
  connect: true,
};
const bus: EventBus = {
  emit: (_context, event, payload, options) => {
    emitted.push({ name: event.name, payload, ...(options ? { options } : {}) });
    return Promise.resolve();
  },
  close: () => Promise.resolve(),
};
const NOW = new Date('2026-12-25T12:00:00Z');

beforeAll(async () => {
  db = await createPlatformTestDatabase([
    filesModule({ storage: testStorage }),
    videoModule({ deps: () => ({}) as VideoDeps }),
    organizationModule,
    coursesModule,
    enrolmentsModule,
    productsModule,
    bookingModule,
    paymentsModule({ deps: () => deps, events: () => Promise.resolve(bus) }),
    studentsModule,
    consentsModule,
    studentImportModule({ auth: () => auth, events: () => Promise.resolve(bus) }),
  ]);
  auth = createAuth({
    databaseUrl: withDatabase(testAppUrl(), db.dbName),
    baseURL: 'http://localhost:3000',
    platformDomain: 'localhost:3000',
    secret: 'test-secret-that-is-at-least-32-characters-long',
    email: { send: async () => undefined },
    organizationPolicy: () => true,
  });
});
beforeEach(() => {
  emitted = [];
});
afterAll(async () => {
  await auth?.close();
  await db?.drop();
});

const services = () => ({ auth, orm: db.orm, events: bus });
const inTenant = <T>(tenantId: string, work: (ctx: TenantContext) => Promise<T>) =>
  withTenant(db.orm, tenantId, (em) => work({ em, tenantId }));
const codeOf = (work: Promise<unknown>) =>
  work.then(
    () => 'resolved',
    (error: unknown) => (error as { code?: unknown }).code ?? error,
  );
const mail = (name: string) => `${name}-${randomUUID()}@example.com`;

async function platform(): Promise<string> {
  const { user } = await auth.api.signUpEmail({
    body: { name: 'Anna Kowalska', email: mail('owner'), password: 'Correct horse 42' },
  });
  const organization = await auth.api.createOrganization({
    body: { name: 'Akademia Anny', slug: `s${randomUUID().slice(0, 8)}`, userId: user.id },
  });
  return organization?.id ?? '';
}

const course = (tenantId: string, title = 'Nawyki', capacity: number | null = null) =>
  inTenant(tenantId, async (ctx) => {
    const slug = `kurs-${randomUUID().slice(0, 8)}`;
    const id = await createCourse(ctx, usage, { title, slug, language: 'pl', start: 'empty' });
    const moduleId = await addModule(ctx, id, { title: 'Start', release: 'immediately' });
    await addLesson(ctx, moduleId, { title: 'Witaj', kind: 'text' });
    if (capacity !== null) {
      await updateCourseSettings(ctx, id, {
        slug,
        visibility: 'private',
        access: 'lifetime',
        prerequisiteCourseId: null,
        capacity,
      });
    }
    return id;
  });

/** A file product, or a bundle of these courses and an e-book (a bundle holds at least two items). */
const product = (tenantId: string, title = 'Ebook', courses?: string[]) =>
  inTenant(tenantId, async (ctx) => {
    const create = (kind: 'file' | 'bundle', name: string) =>
      createProduct(ctx, usage, { kind, title: name, slug: `p-${randomUUID().slice(0, 8)}` });
    if (!courses) return create('file', title);
    const id = await create('bundle', title);
    await setBundleItems(ctx, id, [
      ...courses.map((refId) => ({ kind: 'course' as const, refId })),
      { kind: 'product', refId: await create('file', 'Dodatek') },
    ]);
    return id;
  });

let orderNumber = 0;
/** A paid order, stored as payments keeps it. */
const paid = (
  tenantId: string,
  userId: string,
  item: { kind: string; refId: string },
  amount = 9_900,
) =>
  inTenant(tenantId, async ({ em }) => {
    const order = em.create(PaymentOrder, {
      tenantId,
      number: ++orderNumber,
      status: 'paid',
      currency: 'PLN',
      total: amount,
      refunded: 0,
      installments: 1,
      paidInstallments: 1,
      buyerUserId: userId,
      buyerEmail: 'k@example.com',
      buyerName: 'Kursant',
      checkoutSessionId: null,
      subscriptionId: null,
      couponCode: null,
      method: 'card',
      paidAt: NOW,
      endedAt: null,
    });
    em.create(PaymentOrderItem, { tenantId, order, ...item, title: 'Pozycja', amount });
    em.create(PaymentCharge, {
      tenantId,
      order,
      paymentIntentId: `pi_${randomUUID()}`,
      amount,
      refunded: 0,
    });
    await em.flush();
    return order.id;
  });

describe('adding a student (mockup Students)', () => {
  it('makes a contact, or opens an access with its email, and saves the tags', async () => {
    const tenant = await platform();
    const courseId = await course(tenant);

    const contact = await addStudent(services(), tenant, {
      email: mail('kontakt'),
      name: 'Jan Kos',
      tags: [],
      target: null,
      notify: true,
    });
    expect(emitted).toEqual([]);
    const ola = await addStudent(services(), tenant, {
      email: mail('ola'),
      name: 'Ola Lis',
      tags: ['vip'],
      target: { kind: 'course', refId: courseId },
      notify: true,
    });

    expect(emitted).toMatchObject([{ name: studentEnrolled.name, payload: { welcome: true } }]);
    const { rows } = await studentList(services(), tenant, { page: 1, pageSize: 20 });
    expect(rows).toMatchObject([
      { userId: ola.userId, name: 'Ola Lis', items: 1, tags: ['vip'], active: false },
      { userId: contact.userId, name: 'Jan Kos', items: 0, tags: [], spent: [], lastSeen: null },
    ]);
  });

  it('refuses someone already on the platform, and an item that is gone before any account is made', async () => {
    const tenant = await platform();
    const input = { email: mail('ola'), name: 'Ola Lis', tags: [], target: null, notify: false };
    await addStudent(services(), tenant, input);

    expect(await codeOf(addStudent(services(), tenant, input))).toBe('already-student');
    const gone = { kind: 'product' as const, refId: randomUUID() };
    expect(
      await codeOf(addStudent(services(), tenant, { ...input, email: mail('x'), target: gone })),
    ).toBe('item-gone');
    expect((await studentList(services(), tenant, { page: 1, pageSize: 20 })).total).toBe(1);
  });
});

describe('the students list', () => {
  it('filters by activity and text or tag, with money, products and counts', async () => {
    const tenant = await platform();
    const ola = (await auth.ensureStudent(tenant, mail('ola'), { name: 'Ola Lis' })).userId;
    const jan = (await auth.ensureStudent(tenant, mail('jan'), { name: 'Jan Kos' })).userId;
    await inTenant(tenant, async (ctx) => {
      await recordActivity(ctx, ola, NOW);
      await saveStudentProfile(ctx, { userId: jan, tags: ['wiosna'], note: '' });
    });
    await paid(tenant, jan, { kind: 'course', refId: randomUUID() }, 12_300);
    const list = async (options: { tab?: StudentTab; query?: string }) => {
      const found = await studentList(
        services(),
        tenant,
        { page: 1, pageSize: 20, ...options },
        NOW,
      );
      return found.rows.map((row) => row.userId);
    };

    expect(await list({})).toEqual([jan, ola]);
    expect(await list({ tab: 'active' })).toEqual([ola]);
    expect(await list({ tab: 'inactive' })).toEqual([jan]);
    expect(await list({ tab: 'overdue' })).toEqual([]);
    await inTenant(tenant, async ({ em }) => {
      const order = await em.findOneOrFail(PaymentOrder, { buyerUserId: jan });
      Object.assign(order, { installments: 3, paidInstallments: 1, overdueSince: NOW });
      await em.flush();
    });
    expect(await list({ tab: 'overdue' })).toEqual([jan]);
    expect(await list({ query: 'lis' })).toEqual([ola]);
    expect(await list({ query: 'wiosna' })).toEqual([jan]);
    expect(await list({ query: 'wiosna', tab: 'active' })).toEqual([]);
    expect(await studentList(services(), tenant, { page: 7, pageSize: 1 }, NOW)).toMatchObject({
      page: 2,
      total: 2,
      counts: { all: 2, active: 1 },
      rows: [{ userId: ola, active: true, lastSeen: NOW }],
    });
    expect(
      (await studentList(services(), tenant, { page: 1, pageSize: 1 }, NOW)).rows[0]?.spent,
    ).toEqual([{ currency: 'PLN', amount: 12_300 }]);
    expect((await findStudents(services(), tenant, 'wiosna', 5)).map((s) => s.userId)).toEqual([
      jan,
    ]);
  });
});

describe('the marketing consent (ADR 0042)', () => {
  it('dates the consent in the list and on the page, and the tab lists only who agreed', async () => {
    const tenant = await platform();
    const agreed = await auth.ensureStudent(tenant, mail('ola'), { name: 'Ola' });
    const changed = await auth.ensureStudent(tenant, mail('jan'), { name: 'Jan' });
    await auth.ensureStudent(tenant, mail('ewa'), { name: 'Ewa' });
    await inTenant(tenant, async (ctx) => {
      for (const { userId } of [agreed, changed]) {
        await recordConsents(
          ctx,
          bus,
          {
            userId,
            locale: 'pl',
            source: 'account',
            consents: [{ kind: 'marketing', text: 'Tak' }],
          },
          NOW,
        );
      }
      await withdrawMarketing(ctx, bus, changed.userId);
    });

    const list = await studentList(services(), tenant, {
      tab: 'marketing',
      query: '',
      page: 1,
      pageSize: 20,
    });
    expect(list.rows.map(({ userId, marketingSince }) => ({ userId, marketingSince }))).toEqual([
      { userId: agreed.userId, marketingSince: NOW },
    ]);
    expect((await studentView(services(), tenant, agreed.userId))?.marketingSince).toEqual(NOW);
    expect((await studentView(services(), tenant, changed.userId))?.marketingSince).toBeNull();
  });
});

describe('access given and taken away on the student page', () => {
  it('opens a bundle with its courses, once; ends and reopens a course', async () => {
    const tenant = await platform();
    const courseId = await course(tenant);
    const bundle = await product(tenant, 'Pakiet', [courseId]);
    const { userId } = await auth.ensureStudent(tenant, mail('ola'));
    const grant = (target: { kind: 'course' | 'product'; refId: string }) =>
      grantStudentAccess(services(), tenant, { userId, target, notify: true });

    await grant({ kind: 'product', refId: bundle });

    expect(emitted.map(({ name }) => name).sort()).toEqual([
      studentEnrolled.name,
      productAccessGranted.name,
    ]);
    expect(emitted.find(({ name }) => name === studentEnrolled.name)?.payload).toMatchObject({
      welcome: false,
    });
    expect(await codeOf(grant({ kind: 'product', refId: bundle }))).toBe('has-access');
    expect(await codeOf(grant({ kind: 'course', refId: courseId }))).toBe('has-access');
    await inTenant(tenant, (ctx) =>
      endStudentAccess(ctx, bus, { userId, target: { kind: 'course', refId: courseId } }),
    );
    expect(await inTenant(tenant, (ctx) => hasCourseAccess(ctx, userId, courseId))).toBe(false);
    expect(await codeOf(grant({ kind: 'course', refId: courseId }))).toBe('resolved');
  });

  it("refuses to give access to the team, a stranger or another platform's student", async () => {
    const [tenant, other] = [await platform(), await platform()];
    const refId = await course(tenant);
    const foreign = (await auth.ensureStudent(other, mail('obcy'))).userId;

    for (const userId of [foreign, randomUUID()]) {
      const work = grantStudentAccess(services(), tenant, {
        userId,
        target: { kind: 'course', refId },
        notify: false,
      });
      expect(await codeOf(work)).toBe('not-found');
    }
  });

  it('never takes away what an order still pays for, whatever the access says (ADR 0038)', async () => {
    const tenant = await platform();
    const courseId = await course(tenant);
    const inBundle = await course(tenant, 'W pakiecie');
    const ebook = await product(tenant);
    const bundle = await product(tenant, 'Pakiet', [inBundle]);
    const sale = await inTenant(tenant, (ctx) => productSale(ctx, bundle));
    const bundled = sale?.items?.find((item) => item.kind === 'product')?.refId ?? '';
    const { userId } = await auth.ensureStudent(tenant, mail('ewa'));
    const targets = [
      { kind: 'course' as const, refId: courseId },
      { kind: 'course' as const, refId: inBundle },
      { kind: 'product' as const, refId: ebook },
      { kind: 'product' as const, refId: bundled },
    ];
    for (const target of targets) {
      await grantStudentAccess(services(), tenant, { userId, target, notify: false });
    }
    const orders = [
      await paid(tenant, userId, { kind: 'course', refId: courseId }),
      await paid(tenant, userId, { kind: 'product', refId: bundle }),
      await paid(tenant, userId, { kind: 'product', refId: ebook }),
    ];
    const end = (target: (typeof targets)[number]) =>
      codeOf(inTenant(tenant, (ctx) => endStudentAccess(ctx, bus, { userId, target })));

    for (const target of targets) expect(await end(target)).toBe('not-revocable');
    const before = await studentView(services(), tenant, userId);
    expect(before?.accesses.filter((access) => access.revocable)).toEqual([]);

    await inTenant(tenant, ({ em }) =>
      em.nativeUpdate(PaymentOrder, { id: { $in: orders } }, { status: 'refunded' }),
    );
    for (const target of targets) expect(await end(target)).toBe('resolved');
    expect(await inTenant(tenant, (ctx) => hasProductAccess(ctx, ebook, userId))).toBe(false);
  });
});

describe('access after a purchase ran out', () => {
  it('can be taken away once given by hand again: the old order pays for it no more', async () => {
    const tenant = await platform();
    const courseId = await course(tenant);
    await inTenant(tenant, (ctx) =>
      updateCourseSettings(ctx, courseId, {
        slug: `krotki-${randomUUID().slice(0, 8)}`,
        visibility: 'private',
        access: 'days',
        days: 30,
        prerequisiteCourseId: null,
        capacity: null,
      } as never),
    );
    const { userId } = await auth.ensureStudent(tenant, mail('iza'));
    const target = { kind: 'course' as const, refId: courseId };
    const order = await paid(tenant, userId, target);
    const end = () =>
      codeOf(inTenant(tenant, (ctx) => endStudentAccess(ctx, bus, { userId, target })));
    await grantStudentAccess(services(), tenant, { userId, target, notify: false });
    expect(await end()).toBe('not-revocable');

    await inTenant(tenant, ({ em }) =>
      em.nativeUpdate(PaymentOrder, { id: order }, { paidAt: new Date('2026-01-01T00:00:00Z') }),
    );
    expect(await end()).toBe('resolved');
  });
});

describe('the student page', () => {
  it('shows the person, accesses, orders, tags and note; nobody else opens', async () => {
    const tenant = await platform();
    const courseId = await course(tenant);
    const { userId } = await auth.ensureStudent(tenant, mail('ola'), { name: 'Ola Lis' });
    await grantStudentAccess(services(), tenant, {
      userId,
      target: { kind: 'course', refId: courseId },
      notify: false,
    });
    await inTenant(tenant, (ctx) =>
      saveStudentProfile(ctx, { userId, tags: ['vip'], note: 'Notatka' }),
    );
    await paid(tenant, userId, { kind: 'product', refId: randomUUID() });

    expect(await studentView(services(), tenant, userId)).toMatchObject({
      name: 'Ola Lis',
      tags: ['vip'],
      note: 'Notatka',
      spent: [{ currency: 'PLN', amount: 9_900 }],
      accesses: [
        {
          kind: 'course',
          refId: courseId,
          title: 'Nawyki',
          progress: 0,
          lasts: true,
          revocable: true,
          accessUntil: null,
        },
      ],
      orders: [{ total: 9_900, status: 'paid' }],
    });
    expect(await studentView(services(), tenant, 'nie-uuid')).toBeNull();
    expect(await studentView(services(), await platform(), userId)).toBeNull();
  });
});

describe('the import job (ADR 0038)', () => {
  const job = async (tenantId: string, importId: string) => {
    const entry = db.registry
      .listenersOf(studentImportQueued.name)
      .find(({ moduleId }) => moduleId === 'student-import');
    if (!entry) throw new Error('No import job');
    expect(entry.listener.delivery).toBe('job');
    await inTenant(tenantId, (ctx) => entry.listener.handle({ importId }, ctx));
  };
  const rowOf = (index: number, email = mail(`s${index}`), tags: string[] = ['import']) => ({
    line: index + 2,
    email,
    name: `Kursant ${index}`,
    tags,
  });

  it('works in batches, and sends the welcome emails 50 a minute', async () => {
    const tenant = await platform();
    const refId = await course(tenant);
    const rows = Array.from({ length: 51 }, (_, index) => rowOf(index));
    const importId = await inTenant(tenant, (ctx) =>
      startImport(ctx, bus, {
        rows,
        target: { kind: 'course', refId, title: 'Nawyki' },
        welcome: true,
      }),
    );
    emitted = [];

    await job(tenant, importId);
    expect(await inTenant(tenant, (ctx) => importStatus(ctx))).toMatchObject({
      state: 'running',
      added: 50,
    });
    expect(emitted.filter(({ name }) => name === studentImportQueued.name)).toHaveLength(1);
    const welcomes = () =>
      emitted.filter(
        ({ name, payload }) =>
          name === studentEnrolled.name && (payload as { welcome: boolean }).welcome,
      );
    // Each batch queues its own: an import that stops for good has still written to those it added.
    expect(welcomes()).toHaveLength(50);

    await job(tenant, importId);
    expect(await inTenant(tenant, (ctx) => importStatus(ctx))).toMatchObject({
      state: 'done',
      added: 51,
    });
    const times = welcomes().map(({ options }) => options?.startAfter?.getTime() ?? 0);
    expect(times).toHaveLength(51);
    expect(new Set(times.slice(0, 50)).size).toBe(1);
    expect((times[50] ?? 0) - (times[0] ?? 0)).toBe(60_000);

    // A job delivered again finds the import finished.
    emitted = [];
    await job(tenant, importId);
    expect(emitted).toEqual([]);
  }, 60_000);

  it('updates a student already there, keeps their name, and refuses what does not fit', async () => {
    const tenant = await platform();
    const refId = await course(tenant, 'Mały', 1);
    const email = mail('tomasz');
    const { userId } = await auth.ensureStudent(tenant, email, { name: 'Tomasz Lis' });
    const full = (await auth.ensureStudent(tenant, mail('pelny'))).userId;
    const fullEmail = (await auth.studentOf(tenant, full))?.email ?? '';
    await inTenant(tenant, async (ctx) => {
      await saveStudentProfile(ctx, { userId, tags: ['stary'], note: 'Zostaje' });
      await saveStudentProfile(ctx, {
        userId: full,
        tags: Array.from({ length: 20 }, (_, index) => `t${index}`),
        note: '',
      });
    });
    const importId = await inTenant(tenant, (ctx) =>
      startImport(ctx, bus, {
        rows: [rowOf(0, email, ['nowy']), rowOf(1, fullEmail, ['x']), rowOf(2)],
        target: { kind: 'course', refId, title: 'Mały' },
        welcome: false,
      }),
    );

    await job(tenant, importId);

    expect(await inTenant(tenant, (ctx) => importStatus(ctx))).toMatchObject({
      state: 'done',
      added: 0,
      updated: 1,
      refused: 2,
    });
    expect((await inTenant(tenant, (ctx) => importRefusals(ctx))).map((row) => row.reason)).toEqual(
      ['too-many-tags', 'course-full'],
    );
    expect((await auth.studentOf(tenant, userId))?.name).toBe('Tomasz Lis');
    expect((await inTenant(tenant, (ctx) => studentProfiles(ctx, [userId]))).get(userId)).toEqual({
      tags: ['stary', 'nowy'],
      note: 'Zostaje',
    });
    expect(emitted.some(({ payload }) => (payload as { welcome?: boolean }).welcome === true)).toBe(
      false,
    );
  });

  it('counts an access that lasts as done, and names an item that is gone', async () => {
    const tenant = await platform();
    const refId = await product(tenant);
    const email = mail('ola');
    const { userId } = await auth.ensureStudent(tenant, email);
    await grantStudentAccess(services(), tenant, {
      userId,
      target: { kind: 'product', refId },
      notify: false,
    });
    const run = async (target: { kind: 'product'; refId: string; title: string }) => {
      const id = await inTenant(tenant, (ctx) =>
        startImport(ctx, bus, { rows: [rowOf(0, email)], target, welcome: true }),
      );
      emitted = [];
      await job(tenant, id);
      return inTenant(tenant, (ctx) => importStatus(ctx));
    };

    expect(await run({ kind: 'product', refId, title: 'Ebook' })).toMatchObject({ updated: 1 });
    expect(emitted).toEqual([]);
    expect(await run({ kind: 'product', refId: randomUUID(), title: 'Usunięty' })).toMatchObject({
      refused: 1,
    });
  });
});

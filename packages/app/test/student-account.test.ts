import { certificatesModule } from '@openeduro/certificates';
import { bookingModule } from '@openeduro/booking';
import {
  DEFAULT_SETTINGS as ASSIGNMENT_DEFAULTS,
  assignmentsModule,
  exportSubmissions,
  saveAssignment,
  submitWork,
} from '@openeduro/assignments';
import { randomBytes, randomUUID } from 'node:crypto';
import { createAuth, type Auth, type EmailMessage } from '@openeduro/auth';
import { addComment, commentsModule, exportComments } from '@openeduro/comments';
import { consentsModule, exportConsents, recordConsents } from '@openeduro/consents';
import { couponsModule, exportPersonalCoupons, issuePersonalCoupon } from '@openeduro/coupons';
import {
  addLesson,
  addModule,
  coursesModule,
  createCourse,
  getCourse,
  publishCourse,
  setCoursePrice,
  updateCourseSettings,
} from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import { enrolStudent, enrolmentsModule, exportEnrolments } from '@openeduro/enrolments';
import { filesModule } from '@openeduro/files';
import { testStorage } from '@openeduro/files/testing';
import {
  createFunnel,
  exportStudentFunnels,
  funnelsModule,
  itemReceived,
  publishFunnel,
  saveFunnelDraft,
} from '@openeduro/funnels';
import { invoicingModule, type InvoicingDeps } from '@openeduro/invoicing';
import { MailingContact, contactChanged, connectMailing, mailingModule } from '@openeduro/mailing';
import { FAKE_KEYS, createFakeMailing } from '@openeduro/mailing/testing';
import { organizationModule } from '@openeduro/organization';
import { pagesModule } from '@openeduro/pages';
import {
  PaymentOrder,
  PaymentOrderItem,
  listOrders,
  paymentsModule,
  type PaymentDeps,
} from '@openeduro/payments';
import { fakeStripe } from '@openeduro/payments/testing';
import {
  createRegistry,
  createSecretBox,
  usageGate,
  type EventBus,
  type TenantContext,
} from '@openeduro/platform';
import { createProduct, grantProductAccess, productsModule } from '@openeduro/products';
import {
  DEFAULT_SETTINGS,
  exportAttempts,
  quizzesModule,
  saveQuiz,
  startAttempt,
} from '@openeduro/quizzes';
import { saveStudentProfile, studentProfiles, studentsModule } from '@openeduro/students';
import { testAppUrl, withDatabase } from '@openeduro/testing';
import { videoModule, type VideoDeps } from '@openeduro/video';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { funnelServices } from '../src/funnels';
import {
  deleteStudentAccount,
  requestAccountDeletion,
  studentData,
  studentPurchases,
} from '../src/student-account';
import {
  storefront,
  storefrontCourse,
  storefrontPaths,
  storefrontProduct,
} from '../src/storefront';
import { mailingServices } from '../src/mailing';
import { createPlatformTestDatabase, type PlatformTestDatabase } from './harness';

// ADR 0041: the public catalogue, and the student's own purchases, data and deletion of the account.

let db: PlatformTestDatabase;
let auth: Auth;
let mailDown = false;
const outbox: EmailMessage[] = [];
const usage = usageGate(createRegistry([]));
const deps: PaymentDeps = {
  gateway: fakeStripe(),
  box: createSecretBox(randomBytes(32)),
  connect: true,
};
const mailingDeps = { box: deps.box, clients: createFakeMailing().clients };
const bus: EventBus = { emit: () => Promise.resolve(), close: () => Promise.resolve() };

beforeAll(async () => {
  db = await createPlatformTestDatabase([
    filesModule({ storage: testStorage }),
    videoModule({ deps: () => ({}) as VideoDeps }),
    organizationModule,
    coursesModule,
    enrolmentsModule,
    certificatesModule,
    bookingModule,
    productsModule,
    couponsModule,
    paymentsModule({ deps: () => deps, events: () => Promise.resolve(bus) }),
    invoicingModule({ deps: () => ({}) as InvoicingDeps, events: () => Promise.resolve(bus) }),
    studentsModule,
    commentsModule,
    quizzesModule({ events: () => Promise.resolve(bus) }),
    assignmentsModule({ storage: testStorage }),
    consentsModule,
    pagesModule,
    funnelsModule({ services: () => Promise.resolve(funnelServices(bus)) }),
    mailingModule({
      deps: () => mailingDeps,
      services: () => Promise.resolve(mailingServices(bus, auth)),
    }),
  ]);
  auth = createAuth({
    databaseUrl: withDatabase(testAppUrl(), db.dbName),
    baseURL: 'http://localhost:3000',
    platformDomain: 'localhost:3000',
    secret: 'test-secret-that-is-at-least-32-characters-long',
    email: {
      send: async (message) => {
        if (mailDown) throw new Error('SMTP is down');
        outbox.push(message);
      },
    },
    organizationPolicy: () => true,
  });
});
afterAll(async () => {
  await auth?.close();
  await db?.drop();
});

const services = () => ({ auth, orm: db.orm, events: bus });
const inTenant = <T>(tenantId: string, work: (ctx: TenantContext) => Promise<T>) =>
  withTenant(db.orm, tenantId, (em) => work({ em, tenantId }));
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

/** An attempt at a quiz of the course (ADR 0055), added to it the first time. */
async function startQuiz(ctx: TenantContext, courseId: string, userId: string): Promise<void> {
  const program = (await getCourse(ctx, courseId))?.modules ?? [];
  let lessonId = program.flatMap(({ lessons }) => lessons).find(({ kind }) => kind === 'quiz')?.id;
  if (!lessonId) {
    lessonId = await addLesson(ctx, program[0]?.id ?? '', { title: 'Test', kind: 'quiz' });
    const question = {
      id: randomUUID(),
      text: 'Co dalej?',
      explanation: '',
      type: 'open',
    } as const;
    await saveQuiz(ctx, lessonId, {
      revision: 0,
      settings: DEFAULT_SETTINGS,
      questions: [question],
    });
  }
  await startAttempt(ctx, bus, { userId, lessonId, courseId, timeZone: 'UTC' });
}

/** Work handed in for an assignment of the course (ADR 0056), added to it the first time. */
async function handIn(ctx: TenantContext, courseId: string, userId: string): Promise<void> {
  const program = (await getCourse(ctx, courseId))?.modules ?? [];
  let lessonId = program
    .flatMap(({ lessons }) => lessons)
    .find(({ kind }) => kind === 'assignment')?.id;
  if (!lessonId) {
    lessonId = await addLesson(ctx, program[0]?.id ?? '', { title: 'Plan', kind: 'assignment' });
    await saveAssignment(ctx, lessonId, {
      ...ASSIGNMENT_DEFAULTS,
      revision: 0,
      instructions: 'Napisz plan na najbliższy tydzień.',
      forms: ['text'],
    });
  }
  const work = { text: `Plan ${userId}`, message: '' };
  await submitWork(ctx, bus, { userId, lessonId, courseId, timeZone: 'UTC', ...work });
}

/** A code of a funnel (ADR 0053). */
const giveCode = (ctx: TenantContext, userId: string) =>
  issuePersonalCoupon(ctx, {
    userId,
    kind: 'percent',
    value: 20,
    appliesTo: 'all',
    endsAt: new Date(Date.now() + 86_400_000),
  });

async function course(
  tenantId: string,
  slug: string,
  { visibility = 'public' as 'public' | 'hidden' | 'private', publish = true, price = true } = {},
) {
  return inTenant(tenantId, async (ctx) => {
    const id = await createCourse(ctx, usage, {
      title: `Kurs ${slug}`,
      slug,
      language: 'pl',
      start: 'empty',
    });
    const moduleId = await addModule(ctx, id, { title: 'Start', release: 'immediately' });
    const lessonId = await addLesson(ctx, moduleId, { title: 'Witaj', kind: 'video' });
    await updateCourseSettings(ctx, id, {
      slug,
      visibility,
      access: 'lifetime',
      prerequisiteCourseId: null,
      capacity: null,
    });
    if (price) {
      await setCoursePrice(ctx, id, {
        sale: 'on',
        amount: 49_700,
        currency: 'PLN',
        compareAt: null,
        installments: null,
      });
    }
    if (publish) await publishCourse(ctx, id);
    return { id, lessonId };
  });
}

let number = 0;
const order = (
  tenantId: string,
  userId: string,
  { installments = 1, paidInstallments = 1, status = 'paid', overdueSince = null as Date | null },
) =>
  inTenant(tenantId, async ({ em }) => {
    const row = em.create(PaymentOrder, {
      tenantId,
      number: ++number,
      status,
      currency: 'PLN',
      total: 30_000,
      refunded: 0,
      installments,
      paidInstallments,
      buyerUserId: userId,
      buyerEmail: 'k@example.com',
      buyerName: 'Kursant',
      checkoutSessionId: null,
      subscriptionId: installments > 1 ? `sub_${randomUUID()}` : null,
      couponCode: null,
      method: 'card',
      paidAt: new Date('2026-12-01T12:00:00Z'),
      endedAt: null,
      overdueSince,
    });
    em.create(PaymentOrderItem, {
      tenantId,
      order: row,
      kind: 'course',
      refId: randomUUID(),
      title: 'Kurs',
      amount: 30_000,
    });
    await em.flush();
    return row.id;
  });

const student = async (tenantId: string, name = 'ola') => {
  const email = mail(name);
  return { email, userId: (await auth.ensureStudent(tenantId, email, { name: 'Ola Lis' })).userId };
};
const consent = (kind: 'terms' | 'marketing') => ({ kind, text: `Zgoda ${kind}`, links: [] });
const tokenFor = (email: string) =>
  outbox
    .filter((message) => message.to === email)
    .at(-1)
    ?.text.match(/token=([\w-]+)/)?.[1] ?? '';

describe('the public catalogue', () => {
  it('lists only public items on sale; a hidden course only has its page', async () => {
    const tenant = await platform();
    const other = await platform();
    await course(tenant, 'publiczny');
    await course(tenant, 'ukryty', { visibility: 'hidden' });
    await course(tenant, 'prywatny', { visibility: 'private' });
    await course(tenant, 'szkic', { publish: false });
    await course(tenant, 'bez-ceny', { price: false });
    await inTenant(tenant, (ctx) =>
      createProduct(ctx, usage, { kind: 'file', title: 'Ebook', slug: 'ebook' }),
    );

    await inTenant(tenant, async (ctx) => {
      const found = await storefront(ctx);
      expect(found).toMatchObject({
        cards: [
          { path: '/courses/publiczny', kind: 'course', lessonCount: 1, price: { amount: 49_700 } },
        ],
        counts: { all: 1, courses: 1, files: 0, bundles: 0, meetings: 0 },
        total: 1,
      });
      expect((await storefront(ctx, { type: 'files', page: 9 })).cards).toEqual([]);
      expect(await storefrontPaths(ctx)).toEqual(['/courses/publiczny']);
      expect(await storefrontCourse(ctx, 'publiczny')).toMatchObject({
        hidden: false,
        modules: [{ title: 'Start', lessons: [{ title: 'Witaj', kind: 'video' }] }],
      });
      expect((await storefrontCourse(ctx, 'ukryty'))?.hidden).toBe(true);
      for (const slug of ['prywatny', 'szkic', 'bez-ceny', 'nie-ma', 'a\u0000b']) {
        expect(await storefrontCourse(ctx, slug), slug).toBeNull();
      }
      // A draft product is not sold.
      expect(await storefrontProduct(ctx, 'ebook')).toBeNull();
    });
    expect(await inTenant(other, (ctx) => storefrontCourse(ctx, 'publiczny'))).toBeNull();
  });
});

describe("the student's purchases and data", () => {
  it('shows only their own orders, without abandoned ones, and when access is suspended', async () => {
    const tenant = await platform();
    const ola = await student(tenant);
    const jan = await student(tenant, 'jan');
    const own = await order(tenant, ola.userId, {
      installments: 3,
      overdueSince: new Date('2026-12-20T12:00:00Z'),
    });
    await order(tenant, ola.userId, { status: 'expired' });
    await order(tenant, jan.userId, {});

    const found = await inTenant(tenant, (ctx) => studentPurchases(ctx, ola.userId, { page: 7 }));

    expect(found).toMatchObject({
      total: 1,
      page: 1,
      purchases: [
        { order: { id: own }, documents: [], suspendedAt: new Date('2027-01-03T12:00:00Z') },
      ],
    });
  });

  it('copies their own data only', async () => {
    const tenant = await platform();
    const ola = await student(tenant);
    const jan = await student(tenant, 'jan');
    const { id, lessonId } = await course(tenant, 'nawyki');
    await inTenant(tenant, async (ctx) => {
      for (const { userId } of [ola, jan]) {
        await enrolStudent(ctx, bus, { courseId: id, userId, accessUntil: null, welcome: false });
        await addComment(ctx, { courseId: id, lessonId, userId, body: `Od ${userId}` });
        await startQuiz(ctx, id, userId);
        await handIn(ctx, id, userId);
        await giveCode(ctx, userId);
      }
      await saveStudentProfile(ctx, { userId: ola.userId, tags: ['vip'], note: 'Prywatne' });
      for (const { userId } of [ola, jan]) {
        await recordConsents(ctx, bus, {
          userId,
          locale: 'pl',
          source: 'account',
          consents: [consent('marketing')],
        });
      }
    });

    const data = await inTenant(tenant, (ctx) => studentData(ctx, ola.userId));

    expect(data).toMatchObject({
      orders: [],
      courses: [{ title: 'Kurs nawyki' }],
      comments: [{ body: `Od ${ola.userId}` }],
      assignments: [{ text: `Plan ${ola.userId}`, status: 'waiting', file: null }],
      coupons: [{ value: 20, status: 'active' }],
      consents: [{ kind: 'marketing', text: 'Zgoda marketing' }],
    });
    expect(JSON.stringify(data)).not.toMatch(new RegExp(`Prywatne|vip|${jan.userId}`));
  });
});

describe('deleting the account', () => {
  it('needs the emailed link, then removes the learning and the account but keeps the orders', async () => {
    const tenant = await platform();
    const ola = await student(tenant);
    const jan = await student(tenant, 'jan');
    const { id, lessonId } = await course(tenant, 'nawyki');
    const productId = await inTenant(tenant, async (ctx) => {
      const product = await createProduct(ctx, usage, {
        kind: 'file',
        title: 'Ebook',
        slug: 'ebook',
      });
      for (const { userId } of [ola, jan]) {
        await enrolStudent(ctx, bus, { courseId: id, userId, accessUntil: null, welcome: false });
        await addComment(ctx, { courseId: id, lessonId, userId, body: 'Hej' });
        await startQuiz(ctx, id, userId);
        await handIn(ctx, id, userId);
        await saveStudentProfile(ctx, { userId, tags: ['vip'], note: '' });
      }
      return product;
    });
    await inTenant(tenant, (ctx) =>
      grantProductAccess(ctx, bus, { productId, userId: ola.userId }),
    );
    const orderId = await order(tenant, ola.userId, {});
    await inTenant(tenant, (ctx) =>
      recordConsents(ctx, bus, {
        userId: ola.userId,
        orderId,
        locale: 'pl',
        source: 'checkout',
        consents: [consent('terms'), consent('marketing')],
      }),
    );

    const { id: entry } = await course(tenant, 'lejek');
    await inTenant(tenant, async (ctx) => {
      const funnel = await createFunnel(ctx, usage, { name: 'Lejek' });
      const item = { kind: 'course' as const, id: entry };
      await saveFunnelDraft(ctx, funnel, {
        revision: 0,
        definition: {
          entry: { kind: 'items', items: [item], includeAdded: false },
          goal: null,
          start: 'w',
          steps: [{ id: 'w', type: 'wait', amount: 1, unit: 'days', workdays: false, next: null }],
        },
      });
      await publishFunnel(ctx, funnelServices(bus), funnel);
      for (const { userId } of [ola, jan]) {
        await giveCode(ctx, userId);
        await enrolStudent(ctx, bus, {
          courseId: entry,
          userId,
          accessUntil: null,
          welcome: false,
        });
        await itemReceived(ctx, funnelServices(bus), {
          userId,
          item,
          source: 'own',
          at: new Date(Date.now() + 1000),
        });
      }
      expect((await studentData(ctx, ola.userId)).funnels).toMatchObject([{ funnel: 'Lejek' }]);
    });

    await connectMailing((work) => inTenant(tenant, work), mailingDeps, bus, {
      ...FAKE_KEYS.mailerlite,
      webhookUrl: 'https://app.example.com/x',
    });
    await inTenant(tenant, async (ctx) => {
      for (const { userId } of [ola, jan]) await contactChanged(ctx, bus, userId);
      await ctx.em.nativeUpdate(MailingContact, { userId: ola.userId }, { remoteId: '7' });
      expect((await studentData(ctx, ola.userId)).mailing).toEqual({
        provider: 'mailerlite',
        state: 'new',
      });
      expect((await studentData(ctx, jan.userId)).mailing).toBeNull();
    });

    expect(await requestAccountDeletion(services(), tenant, ola.userId)).toBeNull();
    const token = tokenFor(ola.email);
    expect(token).not.toBe('');
    expect(await deleteStudentAccount(services(), tenant, ola.userId, 'x')).toBe('bad-link');
    expect(await deleteStudentAccount(services(), tenant, jan.userId, token)).toBe('bad-link');
    expect(await auth.studentOf(tenant, ola.userId)).not.toBeNull();

    expect(await deleteStudentAccount(services(), tenant, ola.userId, token)).toBeNull();

    expect(await auth.studentOf(tenant, ola.userId)).toBeNull();
    const ctx = await auth.$context;
    expect(await ctx.internalAdapter.findUserById(ola.userId)).toBeNull();
    await inTenant(tenant, async (context) => {
      expect(new Set((await exportEnrolments(context)).map((row) => row.userId))).toEqual(
        new Set([jan.userId]),
      );
      expect((await exportComments(context)).map((row) => row.userId)).toEqual([jan.userId]);
      expect((await exportAttempts(context)).map((row) => row.userId)).toEqual([jan.userId]);
      expect((await exportSubmissions(context)).map((row) => row.userId)).toEqual([jan.userId]);
      expect([...(await studentProfiles(context, [ola.userId, jan.userId])).keys()]).toEqual([
        jan.userId,
      ]);
      expect((await studentData(context, ola.userId)).products).toEqual([]);
      expect(await exportPersonalCoupons(context, ola.userId)).toEqual([]);
      expect(await exportPersonalCoupons(context, jan.userId)).toHaveLength(1);
      expect((await listOrders(context, { buyerUserId: ola.userId })).total).toBe(1);
      expect(await exportStudentFunnels(context, ola.userId)).toEqual([]);
      expect(await exportStudentFunnels(context, jan.userId)).toHaveLength(1);
      // Left without the person, for the job that deletes them at the mailing service.
      const contacts = await context.em.find(MailingContact, {}, { orderBy: { userId: 'asc' } });
      expect(contacts.map(({ userId, remoteId }) => [userId, remoteId])).toEqual([
        [jan.userId, null],
        [null, '7'],
      ]);
      // What proves the order's contract stays with the order.
      expect((await exportConsents(context)).map((row) => row.kind)).toEqual(['terms']);
    });
  });

  it('keeps an account that belongs to another platform, and what it has there', async () => {
    const first = await platform();
    const second = await platform();
    const ola = await student(first);
    await auth.ensureStudent(second, ola.email);
    const { id } = await course(second, 'drugi');
    await inTenant(second, (ctx) =>
      enrolStudent(ctx, bus, {
        courseId: id,
        userId: ola.userId,
        accessUntil: null,
        welcome: false,
      }),
    );
    await requestAccountDeletion(services(), first, ola.userId);
    const token = tokenFor(ola.email);

    // A link of one platform deletes nothing on another.
    expect(await deleteStudentAccount(services(), second, ola.userId, token)).toBe('bad-link');
    expect(await deleteStudentAccount(services(), first, ola.userId, token)).toBeNull();

    expect(await auth.studentOf(first, ola.userId)).toBeNull();
    expect(await auth.studentOf(second, ola.userId)).not.toBeNull();
    expect(await inTenant(second, (ctx) => exportEnrolments(ctx))).toHaveLength(1);
  });

  it('is refused with installments to pay, for the team, and past the limit of links', async () => {
    const tenant = await platform();
    const ola = await student(tenant);
    await requestAccountDeletion(services(), tenant, ola.userId);
    const token = tokenFor(ola.email);
    await order(tenant, ola.userId, { installments: 3 });
    expect(await requestAccountDeletion(services(), tenant, ola.userId)).toBe('unpaid-plan');
    expect(await deleteStudentAccount(services(), tenant, ola.userId, token)).toBe('unpaid-plan');
    expect(await auth.studentOf(tenant, ola.userId)).not.toBeNull();

    const jan = await student(tenant, 'jan');
    for (let sent = 0; sent < 3; sent += 1) {
      // An email that could not be sent does not count.
      mailDown = true;
      await expect(requestAccountDeletion(services(), tenant, jan.userId)).rejects.toThrow();
      mailDown = false;
      expect(await requestAccountDeletion(services(), tenant, jan.userId)).toBeNull();
    }
    expect(await requestAccountDeletion(services(), tenant, jan.userId)).toBe('too-many');
    expect(await requestAccountDeletion(services(), tenant, randomUUID())).toBe('not-student');
  });
});

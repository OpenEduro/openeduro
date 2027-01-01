import { certificatesModule } from '@openeduro/certificates';
import {
  DEFAULT_SETTINGS as ASSIGNMENT_DEFAULTS,
  assignmentsModule,
  getAssignment,
  saveAssignment,
} from '@openeduro/assignments';
import { randomUUID } from 'node:crypto';
import { createAuth, type Auth } from '@openeduro/auth';
import { couponsModule, createCoupon, setOffers } from '@openeduro/coupons';
import {
  addLesson,
  addModule,
  coursesModule,
  createCourse,
  getCourse,
  setCoursePrice,
} from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import { enrolStudent, enrolmentsModule, hasCourseAccess } from '@openeduro/enrolments';
import { filesModule } from '@openeduro/files';
import { testStorage } from '@openeduro/files/testing';
import { organizationModule } from '@openeduro/organization';
import { paymentsModule, type PaymentDeps } from '@openeduro/payments';
import { fakeStripe } from '@openeduro/payments/testing';
import {
  createRegistry,
  createSecretBox,
  usageGate,
  type EventBus,
  type TenantContext,
} from '@openeduro/platform';
import {
  createProduct,
  getProduct,
  hasProductAccess,
  productsModule,
  setBundleItems,
} from '@openeduro/products';
import { DEFAULT_SETTINGS, getQuiz, quizzesModule, saveQuiz } from '@openeduro/quizzes';
import { withDatabase, testAppUrl } from '@openeduro/testing';
import { videoModule, type VideoDeps } from '@openeduro/video';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  changeCatalogStatus,
  deleteCatalogItem,
  duplicateCatalogItem,
  grantProductByHand,
  productBuyerRows,
} from '../src/catalog-actions';
import { createPlatformTestDatabase, type PlatformTestDatabase } from './harness';

// ADR 0035: the products panel's row actions, composed over the modules.

let db: PlatformTestDatabase;
let auth: Auth;
const usage = usageGate(createRegistry([]));
const stripe = fakeStripe();
const deps: PaymentDeps = { gateway: stripe, box: createSecretBox(randomBytes(32)), connect: true };
const bus: EventBus = { emit: () => Promise.resolve(), close: () => Promise.resolve() };

beforeAll(async () => {
  db = await createPlatformTestDatabase([
    filesModule({ storage: testStorage }),
    videoModule({ deps: () => ({}) as VideoDeps }),
    organizationModule,
    coursesModule,
    enrolmentsModule,
    certificatesModule,
    quizzesModule({ events: () => Promise.resolve(bus) }),
    assignmentsModule({ storage: testStorage }),
    productsModule,
    paymentsModule({ deps: () => deps, events: () => Promise.resolve(bus) }),
    couponsModule,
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

afterAll(async () => {
  await auth?.close();
  await db?.drop();
});

const inTenant = <T>(tenantId: string, work: (ctx: TenantContext) => Promise<T>) =>
  withTenant(db.orm, tenantId, (em) => work({ em, tenantId }));

const slug = (prefix: string) => `${prefix}-${randomUUID().slice(0, 8)}`;

/** A platform with an owner, as the auth module keeps it. */
async function platform(): Promise<string> {
  const { user } = await auth.api.signUpEmail({
    body: {
      name: 'Anna Kowalska',
      email: `owner-${randomUUID()}@example.com`,
      password: 'Correct horse 42',
    },
  });
  const organization = await auth.api.createOrganization({
    body: { name: 'Akademia', slug: `s${randomUUID().slice(0, 8)}`, userId: user.id },
  });
  return organization?.id ?? '';
}

async function course(ctx: TenantContext): Promise<string> {
  const id = await createCourse(ctx, usage, {
    title: 'Pewność siebie',
    slug: slug('kurs'),
    language: 'pl',
    start: 'empty',
  });
  const moduleId = await addModule(ctx, id, { title: 'Start', release: 'immediately' });
  await addLesson(ctx, moduleId, { title: 'Powitanie', kind: 'video' });
  return id;
}

describe('delete (ADR 0035)', () => {
  it('deletes a product or course nothing names', async () => {
    const tenant = randomUUID();
    await inTenant(tenant, async (ctx) => {
      const product = await createProduct(ctx, usage, {
        kind: 'file',
        title: 'Ebook',
        slug: slug('e'),
      });
      const courseId = await course(ctx);
      expect(await deleteCatalogItem(ctx, bus, { kind: 'product', id: product })).toBeNull();
      expect(await deleteCatalogItem(ctx, bus, { kind: 'course', id: courseId })).toBeNull();
      expect(await getProduct(ctx, product)).toBeNull();
      expect(await getCourse(ctx, courseId)).toBeNull();
    });
  });

  it('refuses an item with students, and names the bundles, coupons and offers that hold it', async () => {
    const tenant = randomUUID();
    await inTenant(tenant, async (ctx) => {
      const taught = await course(ctx);
      await enrolStudent(ctx, bus, {
        courseId: taught,
        userId: randomUUID(),
        accessUntil: null,
        welcome: false,
      });
      expect(await deleteCatalogItem(ctx, bus, { kind: 'course', id: taught })).toEqual({
        reason: 'has-buyers',
      });

      const held = await course(ctx);
      const ebook = await createProduct(ctx, usage, {
        kind: 'file',
        title: 'Ebook',
        slug: slug('e'),
      });
      const bundle = await createProduct(ctx, usage, {
        kind: 'bundle',
        title: 'Pakiet Lider',
        slug: slug('p'),
      });
      await setBundleItems(ctx, bundle, [
        { kind: 'course', refId: held },
        { kind: 'product', refId: ebook },
      ]);
      await createCoupon(ctx, {
        code: 'LIDER',
        kind: 'percent',
        value: 10,
        currency: null,
        appliesTo: 'items',
        items: [{ kind: 'course', refId: held }],
        emails: null,
        startsAt: new Date(),
        endsAt: null,
        usesMax: null,
        perPerson: 1,
        minimumAmount: null,
      });
      await setOffers(ctx, { kind: 'course', refId: held }, [
        { kind: 'product', refId: ebook, amount: 900, currency: 'PLN', description: null },
      ]);
      expect(await deleteCatalogItem(ctx, bus, { kind: 'course', id: held })).toEqual({
        reason: 'in-use',
        bundles: ['Pakiet Lider'],
        coupons: ['LIDER'],
        offers: 1,
      });
    });
  });

  it('refuses a course another course requires', async () => {
    const tenant = randomUUID();
    await inTenant(tenant, async (ctx) => {
      const first = await course(ctx);
      const second = await course(ctx);
      const { updateCourseSettings } = await import('@openeduro/courses');
      await updateCourseSettings(ctx, second, {
        slug: slug('drugi'),
        visibility: 'public',
        access: 'lifetime',
        prerequisiteCourseId: first,
        capacity: null,
      });
      expect(await deleteCatalogItem(ctx, bus, { kind: 'course', id: first })).toEqual({
        reason: 'is-prerequisite',
      });
    });
  });
});

describe('duplicate (ADR 0035)', () => {
  it('copies a course or a product under the given name, at a free address', async () => {
    const tenant = randomUUID();
    await inTenant(tenant, async (ctx) => {
      const courseId = await course(ctx);
      await setCoursePrice(ctx, courseId, { sale: 'on', amount: 49_700, currency: 'PLN' });
      const copy = await duplicateCatalogItem(
        ctx,
        usage,
        { kind: 'course', id: courseId },
        {
          title: 'Pewność siebie (kopia)',
        },
      );
      expect(await getCourse(ctx, copy)).toMatchObject({
        title: 'Pewność siebie (kopia)',
        slug: 'pewnosc-siebie-kopia',
        status: 'draft',
        language: 'pl',
      });
      const product = await createProduct(ctx, usage, {
        kind: 'file',
        title: 'Ebook',
        slug: 'ebook',
      });
      const first = await duplicateCatalogItem(
        ctx,
        usage,
        { kind: 'product', id: product },
        {
          title: 'Ebook (kopia)',
        },
      );
      const second = await duplicateCatalogItem(
        ctx,
        usage,
        { kind: 'product', id: product },
        {
          title: 'Ebook (kopia)',
        },
      );
      expect((await getProduct(ctx, first))?.slug).toBe('ebook-kopia');
      expect((await getProduct(ctx, second))?.slug).toBe('ebook-kopia-2');
    });
  });
});

describe('a course with a quiz (ADR 0055)', () => {
  it('is not published while the quiz is empty, and its copy takes the questions', async () => {
    await inTenant(randomUUID(), async (ctx) => {
      const id = await course(ctx);
      const moduleId = (await getCourse(ctx, id))?.modules[0]?.id ?? '';
      const lessonId = await addLesson(ctx, moduleId, { title: 'Egzamin', kind: 'quiz' });
      const publish = () => changeCatalogStatus(ctx, { kind: 'course', id }, 'publish');
      await expect(publish()).rejects.toMatchObject({
        name: 'EmptyQuizzesError',
        lessons: [{ id: lessonId, title: 'Egzamin' }],
      });
      const question = {
        id: randomUUID(),
        type: 'boolean',
        text: 'Czy to działa?',
        explanation: '',
        correct: true,
      } as const;
      await saveQuiz(ctx, lessonId, {
        revision: 0,
        settings: DEFAULT_SETTINGS,
        questions: [question],
      });
      await publish();
      const copyId = await duplicateCatalogItem(
        ctx,
        usage,
        { kind: 'course', id },
        { title: 'Kopia' },
      );
      const copied = (await getCourse(ctx, copyId))?.modules[0]?.lessons[1]?.id ?? '';
      expect((await getQuiz(ctx, copied))?.questions).toEqual([question]);
    });
  });
});

describe('a course with an assignment (ADR 0056)', () => {
  it('is not published without the instructions, and its copy takes them', async () => {
    await inTenant(randomUUID(), async (ctx) => {
      const id = await course(ctx);
      const moduleId = (await getCourse(ctx, id))?.modules[0]?.id ?? '';
      const lessonId = await addLesson(ctx, moduleId, { title: 'Plan', kind: 'assignment' });
      const publish = () => changeCatalogStatus(ctx, { kind: 'course', id }, 'publish');
      await expect(publish()).rejects.toMatchObject({
        name: 'EmptyAssignmentsError',
        lessons: [{ id: lessonId, title: 'Plan' }],
      });
      const instructions = 'Napisz plan na najbliższy tydzień.';
      const settings = { ...ASSIGNMENT_DEFAULTS, instructions };
      await saveAssignment(ctx, lessonId, { revision: 0, ...settings });
      await publish();
      const copyId = await duplicateCatalogItem(
        ctx,
        usage,
        { kind: 'course', id },
        { title: 'Kopia' },
      );
      const copied = (await getCourse(ctx, copyId))?.modules[0]?.lessons[1]?.id ?? '';
      expect((await getAssignment(ctx, copied))?.settings).toEqual(settings);
    });
  });
});

describe('status changes (ADR 0035)', () => {
  it('publishes, takes back, retires, archives and restores, as each kind allows', async () => {
    const tenant = randomUUID();
    await inTenant(tenant, async (ctx) => {
      const courseId = await course(ctx);
      await changeCatalogStatus(ctx, { kind: 'course', id: courseId }, 'publish');
      expect((await getCourse(ctx, courseId))?.status).toBe('published');
      await changeCatalogStatus(ctx, { kind: 'course', id: courseId }, 'draft');
      expect((await getCourse(ctx, courseId))?.status).toBe('draft');
      await changeCatalogStatus(ctx, { kind: 'course', id: courseId }, 'archive');
      expect((await getCourse(ctx, courseId))?.archivedAt).toEqual(expect.any(Date));
      await changeCatalogStatus(ctx, { kind: 'course', id: courseId }, 'restore');
      expect((await getCourse(ctx, courseId))?.archivedAt).toBeNull();
      await expect(
        changeCatalogStatus(ctx, { kind: 'course', id: courseId }, 'retire'),
      ).rejects.toThrow(RangeError);

      const product = await createProduct(ctx, usage, {
        kind: 'file',
        title: 'Ebook',
        slug: slug('e'),
      });
      await changeCatalogStatus(ctx, { kind: 'product', id: product }, 'retire');
      expect((await getProduct(ctx, product))?.status).toBe('retired');
      // An empty product cannot be published: the module says why.
      await expect(
        changeCatalogStatus(ctx, { kind: 'product', id: product }, 'publish'),
      ).rejects.toMatchObject({ code: 'not-ready' });
    });
  });
});

describe('buyers (mockup ProductBuyers, ADR 0035)', () => {
  it('makes no account when the product is gone', async () => {
    const tenant = await platform();
    const ensure = vi.spyOn(auth, 'ensureStudent');
    try {
      await expect(
        grantProductByHand({ auth, orm: db.orm, events: bus }, tenant, {
          productId: '00000000-0000-4000-8000-000000000000',
          email: 'nikt@example.com',
          notify: false,
        }),
      ).rejects.toMatchObject({ code: 'not-found' });
      expect(ensure).not.toHaveBeenCalled();
    } finally {
      ensure.mockRestore();
    }
  });

  it('grants a bundle by hand: its products and its courses open, and the list names the person', async () => {
    const tenant = await platform();
    const services = { auth, orm: db.orm, events: bus };
    const { bundle, courseId } = await inTenant(tenant, async (ctx) => {
      const courseId = await course(ctx);
      const ebook = await createProduct(ctx, usage, {
        kind: 'file',
        title: 'Ebook',
        slug: slug('e'),
      });
      const bundle = await createProduct(ctx, usage, {
        kind: 'bundle',
        title: 'Pakiet',
        slug: slug('p'),
      });
      await setBundleItems(ctx, bundle, [
        { kind: 'course', refId: courseId },
        { kind: 'product', refId: ebook },
      ]);
      return { bundle, courseId };
    });
    const { userId } = await grantProductByHand(services, tenant, {
      productId: bundle,
      email: ' Ola@Example.com ',
      notify: false,
    });
    await inTenant(tenant, async (ctx) => {
      expect(await hasProductAccess(ctx, bundle, userId)).toBe(true);
      expect(await hasCourseAccess(ctx, userId, courseId)).toBe(true);
    });
    // Granting again while it lasts is refused.
    await expect(
      grantProductByHand(services, tenant, {
        productId: bundle,
        email: 'ola@example.com',
        notify: false,
      }),
    ).rejects.toMatchObject({ code: 'has-access' });

    const rows = await productBuyerRows(services, tenant, bundle);
    expect(rows).toEqual([
      expect.objectContaining({
        userId,
        email: 'ola@example.com',
        source: 'manual',
        accessUntil: null,
        payment: null,
      }),
    ]);
  });
});

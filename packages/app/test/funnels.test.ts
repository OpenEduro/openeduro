import { randomBytes, randomUUID } from 'node:crypto';
import { consentsModule, marketingConsents, recordConsents } from '@openeduro/consents';
import { couponsModule } from '@openeduro/coupons';
import {
  addLesson,
  addModule,
  coursesModule,
  createCourse,
  publishCourse,
  updateCourseSettings,
} from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import type { EmailMessage } from '@openeduro/email';
import {
  enrolStudent,
  enrolmentsModule,
  followPurchase,
  recordActivity,
} from '@openeduro/enrolments';
import { filesModule } from '@openeduro/files';
import { testStorage } from '@openeduro/files/testing';
import {
  createFunnel,
  exportStudentFunnels,
  funnelsModule,
  publishFunnel,
  saveFunnelDraft,
  type FunnelDefinition,
  type FunnelStep,
} from '@openeduro/funnels';
import { mailingModule, type MailingDeps } from '@openeduro/mailing';
import { organizationModule } from '@openeduro/organization';
import { pagesModule, publishPage } from '@openeduro/pages';
import { paymentsModule, type PaymentDeps } from '@openeduro/payments';
import { fakeStripe } from '@openeduro/payments/testing';
import {
  createEventBus,
  createRegistry,
  createSecretBox,
  startWorker,
  usageGate,
  type EventBus,
  type TenantContext,
  type Worker,
} from '@openeduro/platform';
import {
  createProduct,
  followProductPurchase,
  grantProductAccess,
  productsModule,
  setBundleItems,
} from '@openeduro/products';
import { videoModule, type VideoDeps } from '@openeduro/video';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  funnelNoticeModule,
  noticesFor,
  unsubscribeByNotice,
  type NoticeAuth,
} from '../src/funnel-notices';
import { funnelChoices, funnelEntryModule, funnelServices } from '../src/funnels';
import { mailingServices } from '../src/mailing';
import { createPlatformPage } from '../src/sales-pages';
import { createPlatformTestDatabase, type PlatformTestDatabase } from './harness';

// ADR 0046: funnels over the real modules, the real job queue and a worker.

let db: PlatformTestDatabase;
let bus: EventBus;
let worker: Worker;
const outbox: EmailMessage[] = [];
/** Everybody is Anna, on every platform. */
const auth: NoticeAuth = {
  sendToStudent: ({ brand, build }) => {
    outbox.push(
      build({
        locale: 'pl',
        to: 'anna@example.com',
        name: 'Anna Nowak',
        brand: { platform: 'Akademia', color: '#C2410C', seller: null, ...brand },
        origin: 'http://akademia.localhost',
      }),
    );
    return Promise.resolve(true);
  },
  sendToTeam: ({ build }) => {
    outbox.push(
      build({
        locale: 'pl',
        to: 'team@example.com',
        platform: 'Akademia',
        origin: 'http://app.localhost',
      }),
    );
    return Promise.resolve();
  },
  studentsOf: (_tenantId, { userIds = [] }) =>
    Promise.resolve(userIds.map((userId) => ({ userId, name: 'Anna Nowak', email: 'a@b.c' }))),
};
const usage = usageGate(createRegistry([]));

beforeAll(async () => {
  const services = async () => funnelServices(await Promise.resolve(bus));
  const deps: PaymentDeps = {
    gateway: fakeStripe(),
    box: createSecretBox(randomBytes(32)),
    connect: true,
  };
  db = await createPlatformTestDatabase([
    filesModule({ storage: testStorage }),
    videoModule({ deps: () => ({}) as VideoDeps }),
    organizationModule,
    coursesModule,
    enrolmentsModule,
    productsModule,
    couponsModule,
    pagesModule,
    consentsModule,
    paymentsModule({ deps: () => deps, events: () => Promise.resolve(bus) }),
    funnelsModule({ services }),
    funnelEntryModule({ services }),
    funnelNoticeModule({ auth: () => auth, events: () => Promise.resolve(bus) }),
    mailingModule({
      deps: () => ({}) as MailingDeps,
      services: () =>
        Promise.resolve(mailingServices(bus, { studentOf: () => Promise.resolve(null) })),
    }),
  ]);
  bus = await createEventBus({ registry: db.registry, databaseUrl: db.appUrl });
  worker = await startWorker({ registry: db.registry, databaseUrl: db.appUrl });
});
afterAll(async () => {
  await worker?.stop();
  await bus?.close();
  await db?.drop();
});

const inTenant = <T>(tenantId: string, work: (ctx: TenantContext) => Promise<T>) =>
  withTenant(db.orm, tenantId, (em) => work({ em, tenantId }));
const runs = (tenantId: string, userId: string) =>
  inTenant(tenantId, (ctx) => exportStudentFunnels(ctx, userId));
const wait = (id: string, next: string | null = null): FunnelStep => ({
  id,
  type: 'wait',
  amount: 2,
  unit: 'days',
  workdays: true,
  next,
});

/** A platform with an ebook, a course and the course's published page. */
async function platform() {
  const tenantId = randomUUID();
  const ids = await inTenant(tenantId, async (ctx) => {
    const course = await createCourse(ctx, usage, {
      title: 'Nawyki',
      slug: 'nawyki',
      language: 'pl',
      start: 'empty',
    });
    const ebook = await createProduct(ctx, usage, {
      kind: 'file',
      title: 'Ebook',
      slug: 'ebook',
    });
    const page = await createPlatformPage(ctx, usage, {
      name: 'Oferta',
      path: '/oferta',
      template: 'sales',
      language: 'pl',
      item: { kind: 'course', id: course },
    });
    await publishPage(ctx, page);
    return { course, ebook, page };
  });
  return { tenantId, ...ids };
}

async function publish(tenantId: string, definition: FunnelDefinition): Promise<void> {
  await inTenant(tenantId, async (ctx) => {
    const id = await createFunnel(ctx, usage, { name: 'Ebook → kurs' });
    await saveFunnelDraft(ctx, id, { revision: 0, definition });
    await publishFunnel(ctx, funnelServices(bus), id);
  });
}

describe('funnels on a platform (ADR 0046)', () => {
  it('lets a buyer in, and on once they buy what the page sells', async () => {
    const { tenantId, course, ebook, page } = await platform();
    await publish(tenantId, {
      entry: { kind: 'items', items: [{ kind: 'product', id: ebook }], includeAdded: false },
      goal: null,
      start: 'offer',
      steps: [
        { id: 'offer', type: 'page', pageId: page, item: null, timeoutDays: 7, next: 'c' },
        {
          id: 'c',
          type: 'condition',
          rule: { kind: 'marketing-consent' },
          yes: 'agreed',
          no: null,
        },
        wait('agreed'),
      ],
    });
    const userId = randomUUID();
    await inTenant(tenantId, async (ctx) => {
      await recordConsents(ctx, bus, {
        userId,
        locale: 'pl',
        source: 'free-claim',
        consents: [{ kind: 'marketing', text: 'Chcę nowości' }],
      });
      await followProductPurchase(ctx, bus, { productId: ebook, userId, paidAt: new Date() });
    });
    await vi.waitFor(
      async () =>
        expect(await runs(tenantId, userId)).toMatchObject([{ status: 'active', stepId: 'offer' }]),
      { timeout: 15_000, interval: 200 },
    );
    await inTenant(tenantId, (ctx) =>
      followPurchase(ctx, bus, { courseId: course, userId, paidAt: new Date() }),
    );
    await vi.waitFor(
      async () => expect(await runs(tenantId, userId)).toMatchObject([{ stepId: 'agreed' }]),
      { timeout: 15_000, interval: 200 },
    );
  });

  it('tells people the creator added from those who came themselves', async () => {
    const { tenantId, course, ebook } = await platform();
    const funnel = (item: { kind: 'course' | 'product'; id: string }, includeAdded: boolean) =>
      publish(tenantId, {
        entry: { kind: 'items', items: [item], includeAdded },
        goal: null,
        start: 'w',
        steps: [wait('w')],
      });
    await funnel({ kind: 'product', id: ebook }, false);
    await funnel({ kind: 'course', id: course }, true);
    const userId = randomUUID();
    await inTenant(tenantId, async (ctx) => {
      await grantProductAccess(ctx, bus, { productId: ebook, userId });
      await enrolStudent(ctx, bus, {
        courseId: course,
        userId,
        accessUntil: null,
        welcome: false,
      });
    });
    await vi.waitFor(async () => expect(await runs(tenantId, userId)).toHaveLength(1), {
      timeout: 15_000,
      interval: 200,
    });
    // Both reports were queued together: the product's had its turn by now.
    await new Promise((resolve) => setTimeout(resolve, 2500));
    expect(await runs(tenantId, userId)).toHaveLength(1);
  });

  it('offers the editor what the platform has: items, pages that sell something, the mailing', async () => {
    const { tenantId, course, ebook, page } = await platform();
    const { about, draft } = await inTenant(tenantId, async (ctx) => {
      const module = await addModule(ctx, course, { title: 'Moduł', release: 'immediately' });
      await addLesson(ctx, module, { title: 'Start', kind: 'video' });
      await addLesson(ctx, module, { title: 'Dalej', kind: 'text' });
      const about = await createPlatformPage(ctx, usage, {
        name: 'O mnie',
        path: '/o-mnie',
        template: 'about',
        language: 'pl',
        item: null,
      });
      const draft = await createPlatformPage(ctx, usage, {
        name: 'Zapis',
        path: '/zapis',
        template: 'sales',
        language: 'pl',
        item: { kind: 'product', id: ebook },
      });
      return { about, draft };
    });
    expect(await inTenant(tenantId, funnelChoices)).toEqual({
      items: [
        { kind: 'product', id: ebook, title: 'Ebook' },
        { kind: 'course', id: course, title: 'Nawyki' },
      ],
      lessons: [
        { courseId: course, id: expect.any(String) as string, title: 'Start' },
        { courseId: course, id: expect.any(String) as string, title: 'Dalej' },
      ],
      pages: [
        { id: about, name: 'O mnie', published: false, offers: false },
        { id: page, name: 'Oferta', published: true, offers: true },
        { id: draft, name: 'Zapis', published: false, offers: true },
      ],
      funnels: [],
      mailing: false,
      currency: 'PLN',
    });
  });

  it('gives nothing of a bundle whose course is full, and lets the person go on (ADR 0053)', async () => {
    const { tenantId, course, ebook } = await platform();
    const [first, second] = [randomUUID(), randomUUID()];
    const bundle = await inTenant(tenantId, async (ctx) => {
      await updateCourseSettings(ctx, course, {
        slug: 'nawyki',
        visibility: 'private',
        access: 'lifetime',
        prerequisiteCourseId: null,
        capacity: 1,
      } as never);
      const id = await createProduct(ctx, usage, {
        kind: 'bundle',
        title: 'Pakiet',
        slug: 'pakiet',
      });
      await setBundleItems(ctx, id, [
        { kind: 'course', refId: course },
        { kind: 'product', refId: ebook },
      ]);
      return id;
    });
    const services = funnelServices(bus);
    const item = { kind: 'product', id: bundle } as const;
    const give = (userId: string) =>
      inTenant(tenantId, async (ctx) => {
        await services.giveAccess(ctx, { userId, item, until: null });
        // The transaction goes on after a refusal.
        return services.hasItem(ctx, userId, item);
      });
    expect(await give(first)).toBe(true);
    expect(await give(first)).toBe(true);
    expect(await give(second)).toBe(false);
    expect(
      await inTenant(tenantId, (ctx) =>
        services.hasItem(ctx, first, { kind: 'course', id: course }),
      ),
    ).toBe(true);
  });

  it('cannot publish what the platform does not have, nor tags before the mailing integration', async () => {
    const { tenantId, ebook } = await platform();
    await expect(
      publish(tenantId, {
        entry: { kind: 'items', items: [{ kind: 'product', id: ebook }], includeAdded: false },
        goal: { kind: 'course', id: randomUUID() },
        start: 'p',
        steps: [
          { id: 'p', type: 'page', pageId: randomUUID(), item: null, timeoutDays: 3, next: 't' },
          { id: 't', type: 'action', action: { kind: 'add-tag', tag: 'lead' }, next: null },
        ],
      }),
    ).rejects.toMatchObject({
      code: 'incomplete',
      problems: [
        { stepId: null, code: 'goal-gone' },
        { stepId: 'p', code: 'page-unavailable' },
        { stepId: 't', code: 'mailing-missing' },
      ],
    });
  });
});

describe('entries and notices (ADR 0054)', () => {
  const soon = { timeout: 15_000, interval: 200 };
  const consent = (tenantId: string, userId: string) =>
    inTenant(tenantId, (ctx) =>
      recordConsents(ctx, bus, {
        userId,
        locale: 'pl',
        source: 'account',
        consents: [{ kind: 'marketing', text: 'Chcę nowości' }],
      }),
    );

  it('lets in whoever agrees to marketing, tells them and the team, and takes them off by the link', async () => {
    const { tenantId, page } = await platform();
    await publish(tenantId, {
      entry: { kind: 'consent' },
      goal: null,
      start: 'n',
      steps: [
        {
          id: 'n',
          type: 'notice',
          title: 'Dziękuję, {imię}',
          text: 'Zobacz, co przygotowałam.',
          link: { kind: 'page', id: page },
          button: 'Zobacz',
          email: true,
          next: 'a',
        },
        { id: 'a', type: 'alert', text: 'Nowa osoba', next: null },
      ],
    });
    const userId = randomUUID();
    outbox.length = 0;
    await consent(tenantId, userId);
    await vi.waitFor(() => expect(outbox).toHaveLength(2), soon);

    const mail = outbox.find(({ to }) => to === 'anna@example.com');
    expect(mail).toMatchObject({ subject: 'Dziękuję, Anna' });
    expect(mail?.text).toContain('Zobacz: http://akademia.localhost/oferta');
    const [notice] = await inTenant(tenantId, (ctx) =>
      noticesFor(ctx, { userId, name: 'Anna Nowak' }),
    );
    expect(notice).toMatchObject({
      title: 'Dziękuję, Anna',
      button: { label: 'Zobacz', path: '/oferta' },
    });
    const link = `/learn/unsubscribe?notice=${notice?.id}`;
    expect(mail?.text).toContain(`Wypisz się: http://akademia.localhost${link}`);
    expect(mail?.unsubscribeUrl).toBe(
      `http://akademia.localhost/learn/api/unsubscribe?notice=${notice?.id}`,
    );
    const team = outbox.find(({ to }) => to === 'team@example.com');
    expect(team?.text).toContain(`- Anna Nowak: http://app.localhost/admin/students/${userId}`);

    const off = (tenant: string, id: string) =>
      inTenant(tenant, (ctx) => unsubscribeByNotice(ctx, bus, id));
    // Another platform's address does not know the notice.
    expect(await off(randomUUID(), notice?.id ?? '')).toBe(false);
    expect(await off(tenantId, 'x')).toBe(false);
    expect(await off(tenantId, notice?.id ?? '')).toBe(true);
    expect(await off(tenantId, notice?.id ?? '')).toBe(true);
    const left = await inTenant(tenantId, (ctx) => marketingConsents(ctx, [userId]));
    expect(left.size).toBe(0);
  });

  it('leads a notice’s button to the course a person has, or to nothing when it is not sold', async () => {
    const { tenantId, course } = await platform();
    const userId = randomUUID();
    const button = (person: string) =>
      inTenant(tenantId, async (ctx) => {
        const notices = await noticesFor(ctx, { userId: person, name: 'Anna' });
        return notices[0]?.button ?? null;
      });
    await publish(tenantId, {
      entry: { kind: 'items', items: [{ kind: 'course', id: course }], includeAdded: true },
      goal: null,
      start: 'n',
      steps: [
        {
          id: 'n',
          type: 'notice',
          title: 'Start',
          text: 'Zacznij dziś.',
          link: { kind: 'course', id: course },
          button: 'Do kursu',
          email: false,
          next: null,
        },
      ],
    });
    await inTenant(tenantId, (ctx) =>
      enrolStudent(ctx, bus, { courseId: course, userId, accessUntil: null, welcome: false }),
    );
    await vi.waitFor(async () => expect(await runs(tenantId, userId)).toHaveLength(1), soon);
    // A draft is nowhere to be seen.
    expect(await button(userId)).toBeNull();
    await inTenant(tenantId, async (ctx) => {
      const module = await addModule(ctx, course, { title: 'Moduł', release: 'immediately' });
      await addLesson(ctx, module, { title: 'Start', kind: 'video' });
      await publishCourse(ctx, course);
    });
    expect(await button(userId)).toEqual({ label: 'Do kursu', path: '/learn/courses/nawyki' });
  });

  it('knows what a person spent and when they were last seen', async () => {
    const { tenantId } = await platform();
    const userId = randomUUID();
    const services = funnelServices(bus);
    await inTenant(tenantId, async (ctx) => {
      expect(await services.lastSeen(ctx, userId)).toBeNull();
      expect([...(await services.spent(ctx, userId))]).toEqual([]);
      const now = new Date('2027-01-05T10:00:00Z');
      await recordActivity(ctx, userId, now);
      expect(await services.lastSeen(ctx, userId)).toEqual(now);
    });
  });
});

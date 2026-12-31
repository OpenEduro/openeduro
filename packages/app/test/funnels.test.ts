import { randomBytes, randomUUID } from 'node:crypto';
import { consentsModule, recordConsents } from '@openeduro/consents';
import { couponsModule } from '@openeduro/coupons';
import {
  addLesson,
  addModule,
  coursesModule,
  createCourse,
  updateCourseSettings,
} from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import { enrolStudent, enrolmentsModule, followPurchase } from '@openeduro/enrolments';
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
import { funnelChoices, funnelEntryModule, funnelServices } from '../src/funnels';
import { mailingServices } from '../src/mailing';
import { createPlatformPage } from '../src/sales-pages';
import { createPlatformTestDatabase, type PlatformTestDatabase } from './harness';

// ADR 0046: funnels over the real modules, the real job queue and a worker.

let db: PlatformTestDatabase;
let bus: EventBus;
let worker: Worker;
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
      entry: { item: { kind: 'product', id: ebook }, includeAdded: false },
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
        entry: { item, includeAdded },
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
    const draft = await inTenant(tenantId, async (ctx) => {
      const module = await addModule(ctx, course, { title: 'Moduł', release: 'immediately' });
      await addLesson(ctx, module, { title: 'Start', kind: 'text' });
      await addLesson(ctx, module, { title: 'Dalej', kind: 'text' });
      await createPlatformPage(ctx, usage, {
        name: 'O mnie',
        path: '/o-mnie',
        template: 'about',
        language: 'pl',
        item: null,
      });
      return createPlatformPage(ctx, usage, {
        name: 'Zapis',
        path: '/zapis',
        template: 'sales',
        language: 'pl',
        item: { kind: 'product', id: ebook },
      });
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
        { id: page, name: 'Oferta', published: true },
        { id: draft, name: 'Zapis', published: false },
      ],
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
        entry: { item: { kind: 'product', id: ebook }, includeAdded: false },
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

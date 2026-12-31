import { randomBytes, randomUUID } from 'node:crypto';
import {
  consentsModule,
  marketingConsents,
  recordConsents,
  withdrawMarketing,
} from '@openeduro/consents';
import { couponsModule, personalCoupons } from '@openeduro/coupons';
import { addLesson, addModule, coursesModule, createCourse } from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import {
  completeLesson,
  enrolmentsModule,
  followPurchase,
  studentCourses,
} from '@openeduro/enrolments';
import { filesModule } from '@openeduro/files';
import { testStorage } from '@openeduro/files/testing';
import {
  createFunnel,
  exportStudentFunnels,
  funnelsModule,
  publishFunnel,
  saveFunnelDraft,
} from '@openeduro/funnels';
import {
  COUPON_FIELDS,
  connectMailing,
  handleMailingWebhook,
  mailingModule,
  type MailingDeps,
} from '@openeduro/mailing';
import { FAKE_KEYS, createFakeMailing } from '@openeduro/mailing/testing';
import { organizationModule } from '@openeduro/organization';
import { pagesModule } from '@openeduro/pages';
import { PaymentOrder, orderPaid, paymentsModule, type PaymentDeps } from '@openeduro/payments';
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
import { createProduct, followProductPurchase, productsModule } from '@openeduro/products';
import { videoModule, type VideoDeps } from '@openeduro/video';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { funnelEntryModule, funnelServices } from '../src/funnels';
import { mailingFeedModule, mailingServices } from '../src/mailing';
import { createPlatformTestDatabase, type PlatformTestDatabase } from './harness';

// ADR 0049: consents, orders and funnels reach the mailing service through the real job queue and a worker.

let db: PlatformTestDatabase;
let bus: EventBus;
let worker: Worker;
const usage = usageGate(createRegistry([]));
const box = createSecretBox(randomBytes(32));
const fake = createFakeMailing();
const deps: MailingDeps = { box, clients: fake.clients };
const people = new Map<string, { email: string; name: string }>();
const auth = {
  studentOf: (_tenant: string, userId: string) => {
    const person = people.get(userId);
    return Promise.resolve(
      person ? { id: userId, ...person, image: null, joinedAt: new Date() } : null,
    );
  },
} as unknown as Parameters<typeof mailingServices>[1];

beforeAll(async () => {
  const funnels = () => Promise.resolve(funnelServices(bus));
  const events = () => Promise.resolve(bus);
  const payments: PaymentDeps = { gateway: fakeStripe(), box, connect: true };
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
    paymentsModule({ deps: () => payments, events }),
    funnelsModule({ services: funnels }),
    funnelEntryModule({ services: funnels }),
    mailingModule({
      deps: () => deps,
      services: () => Promise.resolve(mailingServices(bus, auth)),
    }),
    mailingFeedModule({ events, funnels }),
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
const soon = (check: () => Promise<void> | void) =>
  vi.waitFor(check, { timeout: 20_000, interval: 200 });
function student(name: string) {
  const userId = randomUUID();
  const email = `${userId}@test.pl`;
  people.set(userId, { email, name });
  return { userId, email };
}
const agree = (tenant: string, userId: string, orderId: string | null = null) =>
  inTenant(tenant, (ctx) =>
    recordConsents(ctx, bus, {
      userId,
      orderId,
      locale: 'pl',
      source: orderId ? 'checkout' : 'account',
      consents: [{ kind: 'marketing', text: 'Chcę nowości' }],
    }),
  );
async function platform(): Promise<string> {
  const tenant = randomUUID();
  await connectMailing((work) => inTenant(tenant, work), deps, bus, {
    ...FAKE_KEYS.mailerlite,
    webhookUrl: 'https://app.example.com/x',
  });
  return tenant;
}

describe('the mailing service on a platform (ADR 0049)', () => {
  it('follows the consent both ways; one given with an order counts once it is paid', async () => {
    const tenant = await platform();
    const [ola, jan] = [student('Ola Nowak'), student('Jan')];
    const orderId = await inTenant(tenant, async ({ em }) => {
      const order = em.create(PaymentOrder, {
        tenantId: tenant,
        number: 1,
        status: 'pending',
        currency: 'PLN',
        total: 100,
        refunded: 0,
        installments: 1,
        paidInstallments: 0,
        buyerUserId: jan.userId,
        buyerEmail: 'k@example.com',
        buyerName: 'Kursant',
        checkoutSessionId: null,
        subscriptionId: null,
        couponCode: null,
        method: null,
        paidAt: null,
        endedAt: null,
        overdueSince: null,
      });
      await em.flush();
      return order.id;
    });
    await agree(tenant, jan.userId, orderId);
    await agree(tenant, ola.userId);
    await soon(() => expect(fake.person(ola.email)).toMatchObject({ state: 'active' }));
    expect(fake.person(jan.email)).toBeNull();

    await inTenant(tenant, async (ctx) => {
      await ctx.em.nativeUpdate(
        PaymentOrder,
        { id: orderId },
        { status: 'paid', paidAt: new Date() },
      );
      await bus.emit(ctx, orderPaid, { orderId });
    });
    await soon(() => expect(fake.person(jan.email)).toMatchObject({ state: 'active' }));

    await inTenant(tenant, (ctx) => withdrawMarketing(ctx, bus, ola.userId));
    await soon(() => expect(fake.person(ola.email)).toMatchObject({ state: 'unsubscribed' }));

    fake.change(jan.email, 'unsubscribed');
    const call = fake.webhookCall(jan.email, 'unsubscribe');
    await inTenant(tenant, (ctx) => handleMailingWebhook(ctx, deps, bus, call.body, call.headers));
    await soon(async () => {
      const lasting = await inTenant(tenant, (ctx) => marketingConsents(ctx, [jan.userId]));
      expect(lasting.size).toBe(0);
    });
  });

  it('tags people from a funnel, and lets it ask for a tag the service gave', async () => {
    const tenant = await platform();
    const ola = student('Ola');
    await agree(tenant, ola.userId);
    await soon(() => expect(fake.person(ola.email)).not.toBeNull());
    fake.tag(ola.email, 'klik');
    const ebook = await inTenant(tenant, async (ctx) => {
      const id = await createProduct(ctx, usage, { kind: 'file', title: 'Ebook', slug: 'ebook' });
      const funnel = await createFunnel(ctx, usage, { name: 'Ebook' });
      const wait = { type: 'wait', amount: 1, unit: 'days', workdays: false, next: null } as const;
      await saveFunnelDraft(ctx, funnel, {
        revision: 0,
        definition: {
          entry: { kind: 'items', items: [{ kind: 'product', id }], includeAdded: false },
          goal: null,
          start: 't',
          steps: [
            { id: 't', type: 'action', action: { kind: 'add-tag', tag: 'ebook' }, next: 'c' },
            {
              id: 'c',
              type: 'condition',
              rule: { kind: 'has-tag', tag: 'klik' },
              yes: 'tak',
              no: 'nie',
            },
            { id: 'tak', ...wait },
            { id: 'nie', ...wait },
          ],
        },
      });
      await publishFunnel(ctx, funnelServices(bus), funnel);
      return id;
    });
    await inTenant(tenant, (ctx) =>
      followProductPurchase(ctx, bus, {
        productId: ebook,
        userId: ola.userId,
        paidAt: new Date(),
      }),
    );
    await soon(async () => {
      const runs = await inTenant(tenant, (ctx) => exportStudentFunnels(ctx, ola.userId));
      expect(runs).toMatchObject([{ stepId: 'tak' }]);
    });
    expect(fake.person(ola.email)?.tags).toEqual(['klik', 'ebook']);
  });

  it('opens a course to try, gives a code the service can show, and sees the lesson done (ADR 0053)', async () => {
    const tenant = await platform();
    const ola = student('Ola');
    await agree(tenant, ola.userId);
    const lesson = { userId: ola.userId, timeZone: 'Europe/Warsaw' };
    const { ebook, courseId, lessonId } = await inTenant(tenant, async (ctx) => {
      const id = await createProduct(ctx, usage, { kind: 'file', title: 'Ebook', slug: 'ebook' });
      const made = await createCourse(ctx, usage, {
        title: 'Nawyki',
        slug: 'nawyki',
        language: 'pl',
        start: 'empty',
      });
      const module = await addModule(ctx, made, { title: 'Moduł', release: 'immediately' });
      const first = await addLesson(ctx, module, { title: 'Start', kind: 'text' });
      await ctx.em.execute("update course set status = 'published' where id = ?", [made]);
      const item = { kind: 'course', id: made } as const;
      const funnel = await createFunnel(ctx, usage, { name: 'Ebook' });
      await saveFunnelDraft(ctx, funnel, {
        revision: 0,
        definition: {
          entry: { kind: 'items', items: [{ kind: 'product', id }], includeAdded: false },
          goal: item,
          start: 'try',
          steps: [
            { id: 'try', type: 'access', item, forGood: false, days: 7, next: 'code' },
            {
              id: 'code',
              type: 'coupon',
              discount: 'percent',
              value: 30,
              currency: 'PLN',
              appliesTo: 'items',
              item,
              validFor: 3,
              unit: 'days',
              next: 'done',
            },
            {
              id: 'done',
              type: 'until',
              rule: { kind: 'lesson-done', courseId: made, lessonId: first },
              timeoutDays: 7,
              yes: 'offer',
              no: null,
            },
            { id: 'offer', type: 'page', pageId: null, item, timeoutDays: 3, next: null },
          ],
        },
      });
      await publishFunnel(ctx, funnelServices(bus), funnel);
      return { ebook: id, courseId: made, lessonId: first };
    });
    const at = async () =>
      (await inTenant(tenant, (ctx) => exportStudentFunnels(ctx, ola.userId)))[0];
    await inTenant(tenant, (ctx) =>
      followProductPurchase(ctx, bus, {
        productId: ebook,
        userId: ola.userId,
        paidAt: new Date(),
      }),
    );
    await soon(async () => expect(await at()).toMatchObject({ stepId: 'done' }));

    // Trying the course opens it, but the goal is having it.
    const [enrolled] = await inTenant(tenant, (ctx) => studentCourses(ctx, ola.userId));
    expect(enrolled).toMatchObject({ courseId, source: 'trial', hasAccess: true });
    const [coupon] = await inTenant(tenant, (ctx) => personalCoupons(ctx, ola.userId));
    expect(coupon).toMatchObject({ value: 30, items: [{ kind: 'course', refId: courseId }] });
    await soon(() =>
      expect(fake.fields(ola.email)).toEqual({
        [COUPON_FIELDS.code]: coupon?.code,
        [COUPON_FIELDS.validUntil]: expect.stringContaining(
          String(coupon?.endsAt?.getFullYear()),
        ) as string,
      }),
    );

    await inTenant(tenant, (ctx) => completeLesson(ctx, bus, { ...lesson, courseId, lessonId }));
    await soon(async () => expect(await at()).toMatchObject({ stepId: 'offer' }));
    await inTenant(tenant, (ctx) =>
      followPurchase(ctx, bus, { courseId, userId: ola.userId, paidAt: new Date() }),
    );
    await soon(async () => expect(await at()).toMatchObject({ status: 'goal' }));
  });
});

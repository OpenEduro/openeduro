import { randomBytes, randomUUID } from 'node:crypto';
import {
  addLesson,
  addModule,
  coursesModule,
  createCourse,
  publishCourse,
  setCoursePrice,
} from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import { Enrolment, enrolmentsModule, studentEnrolled } from '@openeduro/enrolments';
import { filesModule } from '@openeduro/files';
import { testStorage } from '@openeduro/files/testing';
import { organizationModule } from '@openeduro/organization';
import {
  ProductAccess,
  createProduct,
  productsModule,
  setBundleItems,
  setProductStatus,
} from '@openeduro/products';
import {
  PaymentOrder,
  accessChanged,
  connectStripe,
  handleStripeEvent,
  orderCanceled,
  orderPaid,
  orderRefunded,
  paymentsModule,
  receiveStripeEvent,
  refreshPaymentAccount,
  refundOrder,
  startCheckout,
  type PaymentDeps,
} from '@openeduro/payments';
import { fakeStripe, type FakeStripe } from '@openeduro/payments/testing';
import {
  createRegistry,
  createSecretBox,
  usageGate,
  type EventBus,
  type TenantContext,
} from '@openeduro/platform';
import { videoModule, type VideoDeps } from '@openeduro/video';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { saleItems } from '../src/catalog';
import { purchaseAccessModule } from '../src/purchases';
import { createPlatformTestDatabase, type PlatformTestDatabase } from './harness';

// PLAN 3 (ADR 0030): a paid order opens its course to the buyer; a refunded one closes it again.

let db: PlatformTestDatabase;
let stripe: FakeStripe;
let deps: PaymentDeps;
let bus: EventBus & { emitted: { name: string; payload: unknown }[] };
const box = createSecretBox(randomBytes(32));
const usage = usageGate(createRegistry([]));
/** Buyers who deleted their accounts. */
const left = new Set<string>();
const named = new Map<string, string>();
const RETURN = 'https://anna.test/checkout/done';

beforeAll(async () => {
  db = await createPlatformTestDatabase([
    filesModule({ storage: testStorage }),
    // Courses depend on video; nothing here plays one.
    videoModule({ deps: () => ({}) as VideoDeps }),
    organizationModule,
    coursesModule,
    enrolmentsModule,
    paymentsModule({ deps: () => deps, events: () => Promise.resolve(bus) }),
    productsModule,
    purchaseAccessModule({
      events: () => Promise.resolve(bus),
      auth: () => ({
        memberRole: (_tenantId, userId) => Promise.resolve(left.has(userId) ? null : 'student'),
        nameNewStudent: (userId, name) => {
          named.set(userId, name);
          return Promise.resolve();
        },
      }),
    }),
  ]);
});

beforeEach(() => {
  stripe = fakeStripe();
  deps = { gateway: stripe, box, connect: true };
  const emitted: { name: string; payload: unknown }[] = [];
  bus = {
    emitted,
    emit: (_context, event, payload) => {
      emitted.push({ name: event.name, payload });
      return Promise.resolve();
    },
    close: () => Promise.resolve(),
  };
});

afterAll(async () => {
  await db?.drop();
});

const inTenant = <T>(tenantId: string, work: (ctx: TenantContext) => Promise<T>) =>
  withTenant(db.orm, tenantId, (em) => work({ em, tenantId }));

/** A platform that takes payments, selling a published course for life. */
async function sellingPlatform(): Promise<{ tenantId: string; courseId: string }> {
  const tenantId = randomUUID();
  const courseId = await inTenant(tenantId, async (ctx) => {
    const id = await createCourse(ctx, usage, {
      title: 'Pewność siebie',
      slug: 'pewnosc',
      language: 'pl',
      start: 'empty',
    });
    const moduleId = await addModule(ctx, id, { title: 'Start', release: 'immediately' });
    await addLesson(ctx, moduleId, { title: 'Powitanie', kind: 'video' });
    await publishCourse(ctx, id);
    await setCoursePrice(ctx, id, { sale: 'on', amount: 49_700, currency: 'PLN' });
    await connectStripe(ctx, deps, { email: null, returnUrl: RETURN, refreshUrl: RETURN });
    return id;
  });
  const [account = ''] = [...stripe.accounts.keys()];
  stripe.setAccount(account);
  await inTenant(tenantId, (ctx) => refreshPaymentAccount(ctx, deps));
  return { tenantId, courseId };
}

/** Stripe delivers an event; the payments job handles it. */
async function deliver(tenantId: string, type: string, objectId: string): Promise<void> {
  const event = stripe.event(type, objectId);
  const received = await inTenant(tenantId, (ctx) =>
    receiveStripeEvent(ctx, bus, { stripeEventId: event.id, type }),
  );
  if (received) await inTenant(tenantId, (ctx) => handleStripeEvent(ctx, deps, bus, received));
}

/** Runs the purchase-access job of an order event, as the worker does. */
async function follow(tenantId: string, eventName: string, orderId: string): Promise<void> {
  const job = db.registry
    .listenersOf(eventName)
    .find((entry) => entry.moduleId === 'purchase-access');
  if (!job) throw new Error(`No purchase-access job for ${eventName}`);
  expect(job.listener.delivery).toBe('job');
  await inTenant(tenantId, (ctx) => job.listener.handle({ orderId }, ctx));
}

const enrolmentsOf = (tenantId: string, userId: string) =>
  inTenant(tenantId, ({ em }) => em.find(Enrolment, { userId }));

describe('access from orders (PLAN 3, ADR 0030)', () => {
  it('opens the course to its buyer when the order is paid, and closes it when refunded', async () => {
    const { tenantId, courseId } = await sellingPlatform();
    const buyer = { userId: randomUUID(), email: 'marta@example.com', name: 'Marta Nowak' };
    const started = await inTenant(tenantId, async (ctx) =>
      startCheckout(ctx, deps, {
        items: (await saleItems(ctx, [{ kind: 'course', id: courseId }])).items,
        buyer,
        installments: 1,
        returnUrl: RETURN,
      }),
    );
    const [checkoutId = ''] = [...stripe.checkouts.keys()];
    stripe.pay(checkoutId);
    await deliver(tenantId, 'checkout.session.completed', checkoutId);
    expect(bus.emitted).toContainEqual({
      name: orderPaid.name,
      payload: { orderId: started.orderId },
    });

    await follow(tenantId, orderPaid.name, started.orderId);
    await follow(tenantId, orderPaid.name, started.orderId);
    const [enrolment] = await enrolmentsOf(tenantId, buyer.userId);
    expect(enrolment).toMatchObject({ courseId, source: 'purchase', accessUntil: null });
    expect(named.get(buyer.userId)).toBe('Marta Nowak');
    expect(bus.emitted.filter(({ name }) => name === studentEnrolled.name)).toEqual([
      { name: studentEnrolled.name, payload: { enrolmentId: enrolment?.id, welcome: true } },
    ]);

    await inTenant(tenantId, (ctx) => refundOrder(ctx, deps, started.orderId));
    const [charge] = [...stripe.charges.values()];
    await deliver(tenantId, 'charge.refunded', charge?.id ?? '');
    expect(bus.emitted).toContainEqual({
      name: orderRefunded.name,
      payload: { orderId: started.orderId },
    });
    await follow(tenantId, orderRefunded.name, started.orderId);
    const [closed] = await enrolmentsOf(tenantId, buyer.userId);
    expect(closed?.accessUntil?.getTime()).toBeLessThanOrEqual(Date.now());
  });

  it('opens an order discounted to nothing, but takes no name from it: nobody proved the address', async () => {
    const { tenantId, courseId } = await sellingPlatform();
    const buyer = { userId: randomUUID(), email: 'obca@example.com', name: 'Wpisane Cudze' };
    const { orderId } = await inTenant(tenantId, async (ctx) =>
      startCheckout(
        ctx,
        deps,
        {
          items: (await saleItems(ctx, [{ kind: 'course', id: courseId }])).items.map((item) => ({
            ...item,
            discount: item.amount,
          })),
          buyer,
          installments: 1,
          returnUrl: RETURN,
        },
        bus,
      ),
    );
    await follow(tenantId, orderPaid.name, orderId);
    expect(await enrolmentsOf(tenantId, buyer.userId)).toHaveLength(1);
    expect(named.has(buyer.userId)).toBe(false);
  });

  it('gives nothing back to a buyer who deleted their account (ADR 0041)', async () => {
    const { tenantId, courseId } = await sellingPlatform();
    const buyer = { userId: randomUUID(), email: 'ola@example.com', name: 'Ola Nowak' };
    const { orderId } = await inTenant(tenantId, async (ctx) =>
      startCheckout(ctx, deps, {
        items: (await saleItems(ctx, [{ kind: 'course', id: courseId }])).items,
        buyer,
        installments: 1,
        returnUrl: RETURN,
      }),
    );
    const [checkoutId = ''] = [...stripe.checkouts.keys()];
    stripe.pay(checkoutId);
    await deliver(tenantId, 'checkout.session.completed', checkoutId);

    // The order still pays, as after a partial refund.
    left.add(buyer.userId);
    await follow(tenantId, orderRefunded.name, orderId);
    expect(await enrolmentsOf(tenantId, buyer.userId)).toEqual([]);
    await follow(tenantId, orderPaid.name, orderId);
    expect(named.has(buyer.userId)).toBe(false);
  });

  it('opens a bundle and its courses; a refund closes them, but not a course another order pays for', async () => {
    const { tenantId, courseId } = await sellingPlatform();
    const second = await inTenant(tenantId, async (ctx) => {
      const id = await createCourse(ctx, usage, {
        title: 'Drugi kurs',
        slug: 'drugi',
        language: 'pl',
        start: 'empty',
      });
      const moduleId = await addModule(ctx, id, { title: 'Start', release: 'immediately' });
      await addLesson(ctx, moduleId, { title: 'Powitanie', kind: 'video' });
      await publishCourse(ctx, id);
      return id;
    });
    const bundle = await inTenant(tenantId, async (ctx) => {
      const id = await createProduct(ctx, usage, {
        kind: 'bundle',
        title: 'Pakiet',
        slug: 'pakiet',
        price: { amount: 79_700, currency: 'PLN' },
      });
      await setBundleItems(ctx, id, [
        { kind: 'course', refId: courseId },
        { kind: 'course', refId: second },
      ]);
      await setProductStatus(ctx, id, 'active');
      return id;
    });
    const buyer = { userId: randomUUID(), email: 'ola@example.com', name: 'Ola Nowak' };
    const buy = async (refs: { kind: 'course' | 'product'; id: string }[]) => {
      const started = await inTenant(tenantId, async (ctx) =>
        startCheckout(ctx, deps, {
          items: (await saleItems(ctx, refs)).items,
          buyer,
          installments: 1,
          returnUrl: RETURN,
        }),
      );
      const paid = stripe.pay(started.checkoutSessionId);
      await deliver(tenantId, 'checkout.session.completed', started.checkoutSessionId);
      await follow(tenantId, orderPaid.name, started.orderId);
      return { ...started, paid };
    };

    const bundleOrder = await buy([{ kind: 'product', id: bundle }]);
    await buy([{ kind: 'course', id: courseId }]);
    const open = async () =>
      (await enrolmentsOf(tenantId, buyer.userId))
        .filter((row) => !row.accessUntil || row.accessUntil > new Date())
        .map((row) => row.courseId)
        .sort();
    expect(await open()).toEqual([courseId, second].sort());
    expect(
      await inTenant(tenantId, ({ em }) => em.count(ProductAccess, { userId: buyer.userId })),
    ).toBe(1);

    await inTenant(tenantId, (ctx) => refundOrder(ctx, deps, bundleOrder.orderId));
    const charge = [...stripe.charges.values()].find(
      (item) => item.paymentIntentId === bundleOrder.paid.paymentIntentId,
    );
    await deliver(tenantId, 'charge.refunded', charge?.id ?? '');
    await follow(tenantId, orderRefunded.name, bundleOrder.orderId);
    // The course bought on its own stays open; the bundle's other course closes.
    expect(await open()).toEqual([courseId]);
  });

  it('suspends the course of an installment unpaid for too long, and opens it when paid (ADR 0039)', async () => {
    const { tenantId, courseId } = await sellingPlatform();
    await inTenant(tenantId, (ctx) =>
      setCoursePrice(ctx, courseId, {
        sale: 'on',
        amount: 49_700,
        currency: 'PLN',
        installments: 3,
      }),
    );
    const buyer = { userId: randomUUID(), email: 'jan@example.com', name: 'Jan Nowak' };
    const { orderId, checkoutSessionId } = await inTenant(tenantId, async (ctx) =>
      startCheckout(ctx, deps, {
        items: (await saleItems(ctx, [{ kind: 'course', id: courseId }])).items,
        buyer,
        installments: 3,
        returnUrl: RETURN,
      }),
    );
    const subscriptionId = stripe.pay(checkoutSessionId).subscriptionId ?? '';
    await deliver(tenantId, 'checkout.session.completed', checkoutSessionId);
    await follow(tenantId, orderPaid.name, orderId);
    const open = async () => {
      const [enrolment] = await enrolmentsOf(tenantId, buyer.userId);
      return enrolment !== undefined && !enrolment.accessUntil;
    };

    const invoice = stripe.failInvoice(subscriptionId, 16_566);
    await deliver(tenantId, 'invoice.payment_failed', invoice.id);
    await follow(tenantId, accessChanged.name, orderId);
    expect(await open()).toBe(true);
    await inTenant(tenantId, async ({ em }) => {
      const order = await em.findOneOrFail(PaymentOrder, { id: orderId });
      order.overdueSince = new Date(Date.now() - 15 * 24 * 60 * 60 * 1000);
      await em.flush();
    });
    await follow(tenantId, accessChanged.name, orderId);
    expect(await open()).toBe(false);

    stripe.payOpenInvoice(invoice.id);
    await deliver(tenantId, 'invoice.paid', invoice.id);
    await follow(tenantId, accessChanged.name, orderId);
    expect(await open()).toBe(true);
  });

  it('follows every order event, and an order the platform does not have opens nothing', async () => {
    const { tenantId } = await sellingPlatform();
    for (const event of [orderPaid, orderRefunded, orderCanceled, accessChanged]) {
      await follow(tenantId, event.name, randomUUID());
    }
    expect(bus.emitted).toEqual([]);
  });
});

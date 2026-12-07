import { randomBytes, randomUUID } from 'node:crypto';
import {
  Course,
  CourseLesson,
  CourseLessonFile,
  CourseModule,
  addLesson,
  addModule,
  createCourse,
  publishCourse,
  setCoursePrice,
  updateCourseSettings,
} from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import {
  createRegistry,
  createSecretBox,
  usageGate,
  type EventBus,
  type TenantContext,
} from '@openeduro/platform';
import { createTestDatabase, expectTenantIsolation, type TestDatabase } from '@openeduro/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PaymentAccount,
  PaymentCharge,
  PaymentEvent,
  PaymentOrder,
  PaymentOrderItem,
  cancelPlatformSubscriptions,
  checkoutOrder,
  confirmCheckout,
  connectStripe,
  getOrder,
  handleStripeEvent,
  limitOrderInstallments,
  orderCanceled,
  orderPaid,
  orderRefunded,
  purchasedCourses,
  receiveStripeEvent,
  refreshPaymentAccount,
  refundOrder,
  startCourseCheckout,
  stripeEventReceived,
  StripeRefused,
  StripeUnreachable,
  tenantOfStripeAccount,
  type PaymentDeps,
} from '../src/index';
import { fakeStripe, type FakeStripe } from '../src/testing';

let db: TestDatabase;
let stripe: FakeStripe;
let deps: PaymentDeps;
let bus: EventBus & { emitted: { name: string; payload: unknown }[] };
const box = createSecretBox(randomBytes(32));
const usage = usageGate(createRegistry([]));

beforeAll(async () => {
  db = await createTestDatabase({
    entities: [
      Course,
      CourseModule,
      CourseLesson,
      CourseLessonFile,
      PaymentAccount,
      PaymentOrder,
      PaymentOrderItem,
      PaymentCharge,
      PaymentEvent,
    ],
  });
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

const BUYER = { userId: 'user-marta', email: 'marta@example.com', name: 'Marta Nowak' };
const RETURN = 'https://anna.test/checkout/done';

/** A platform whose Stripe account takes payments, and a published course sold at a price. */
async function sellingPlatform(price: Record<string, unknown> = {}) {
  const tenant = randomUUID();
  const courseId = await inTenant(tenant, async (ctx) => {
    const id = await createCourse(ctx, usage, {
      title: 'Pewność siebie',
      slug: 'pewnosc',
      language: 'pl',
      start: 'empty',
    });
    const moduleId = await addModule(ctx, id, { title: 'Start', release: 'immediately' });
    await addLesson(ctx, moduleId, { title: 'Powitanie', kind: 'video' });
    await publishCourse(ctx, id);
    await setCoursePrice(ctx, id, {
      sale: 'on',
      amount: 49_700,
      currency: 'PLN',
      ...price,
    } as never);
    await connectStripe(ctx, deps, { email: null, returnUrl: RETURN, refreshUrl: RETURN });
    return id;
  });
  const [account] = [...stripe.accounts.keys()];
  stripe.setAccount(account ?? '');
  await inTenant(tenant, (ctx) => refreshPaymentAccount(ctx, deps));
  return { tenant, courseId, account: account ?? '' };
}

const checkout = (tenant: string, courseId: string, installments = 1) =>
  inTenant(tenant, (ctx) =>
    startCourseCheckout(ctx, deps, { courseId, buyer: BUYER, installments, returnUrl: RETURN }),
  );

/** Stripe delivers an event: it is received, then handled in the background, as the webhook and the job do. */
async function deliver(tenant: string, type: string, objectId: string) {
  const event = stripe.event(type, objectId);
  const received = await inTenant(tenant, (ctx) =>
    receiveStripeEvent(ctx, bus, { stripeEventId: event.id, type }),
  );
  if (received) await inTenant(tenant, (ctx) => handleStripeEvent(ctx, deps, bus, received));
  return event;
}

const emittedNames = () => bus.emitted.map(({ name }) => name);

const purchased = (tenant: string, orderId: string) =>
  inTenant(tenant, (ctx) => purchasedCourses(ctx, orderId));

/** A checkout of the course, paid and confirmed by Stripe's event; the charge's payment intent. */
async function paidOrder(tenant: string, courseId: string, installments = 1) {
  const started = await checkout(tenant, courseId, installments);
  const [checkoutId = ''] = [...stripe.checkouts.entries()]
    .filter(([, session]) => session.request.orderId === started.orderId)
    .map(([id]) => id);
  const paid = stripe.pay(checkoutId);
  await deliver(tenant, 'checkout.session.completed', checkoutId);
  return { ...started, paid };
}

describe('orders and checkout (PLAN 3, ADR 0030)', () => {
  it('starts a checkout for a course on the platform’s own account, with the methods it takes', async () => {
    const { tenant, courseId, account } = await sellingPlatform();

    const started = await checkout(tenant, courseId);
    expect(started).toMatchObject({ number: 1, total: 49_700, currency: 'PLN' });
    expect(started.clientSecret).toBeTruthy();
    const [session] = [...stripe.checkouts.values()];
    expect(session?.scope).toEqual({ mode: 'connect', account });
    expect(session?.request).toMatchObject({
      orderId: started.orderId,
      currency: 'PLN',
      amount: 49_700,
      installments: null,
      methods: ['card', 'blik', 'p24'],
      name: 'Pewność siebie',
      email: BUYER.email,
    });
    expect(await inTenant(tenant, (ctx) => getOrder(ctx, started.orderId))).toMatchObject({
      number: 1,
      status: 'pending',
      items: [{ kind: 'course', refId: courseId, title: 'Pewność siebie', amount: 49_700 }],
    });
    expect((await checkout(tenant, courseId)).number).toBe(2);
  });

  it('refuses a checkout when the platform cannot take payments or the course is not for sale', async () => {
    const { tenant, courseId, account } = await sellingPlatform();
    await inTenant(tenant, (ctx) => setCoursePrice(ctx, courseId, { sale: 'off' }));
    await expect(checkout(tenant, courseId)).rejects.toMatchObject({ code: 'not-for-sale' });
    await inTenant(tenant, (ctx) =>
      setCoursePrice(ctx, courseId, { sale: 'on', amount: 49_700, currency: 'PLN' }),
    );
    await expect(checkout(tenant, courseId, 3)).rejects.toMatchObject({ code: 'not-for-sale' });
    // A private course is only for students added by hand.
    await inTenant(tenant, (ctx) =>
      updateCourseSettings(ctx, courseId, {
        slug: 'pewnosc',
        visibility: 'private',
        access: 'lifetime',
        prerequisiteCourseId: null,
        capacity: null,
      }),
    );
    await expect(checkout(tenant, courseId)).rejects.toMatchObject({ code: 'not-for-sale' });
    await inTenant(tenant, (ctx) =>
      updateCourseSettings(ctx, courseId, {
        slug: 'pewnosc',
        visibility: 'hidden',
        access: 'lifetime',
        prerequisiteCourseId: null,
        capacity: null,
      }),
    );
    stripe.setAccount(account, { chargesEnabled: false, currentlyDue: ['individual.id_number'] });
    await inTenant(tenant, (ctx) => refreshPaymentAccount(ctx, deps));
    await expect(checkout(tenant, courseId)).rejects.toMatchObject({ code: 'not-ready' });
    await expect(checkout(randomUUID(), courseId)).rejects.toMatchObject({ code: 'not-ready' });
  });

  it('marks an order paid once, whatever Stripe delivers again, and says so to enrolments', async () => {
    const { tenant, courseId } = await sellingPlatform();
    const started = await checkout(tenant, courseId);
    const [checkoutId] = [...stripe.checkouts.keys()];
    stripe.pay(checkoutId ?? '');

    const event = await deliver(tenant, 'checkout.session.completed', checkoutId ?? '');
    expect(await inTenant(tenant, (ctx) => getOrder(ctx, started.orderId))).toMatchObject({
      status: 'paid',
      paidInstallments: 1,
    });
    expect(bus.emitted).toContainEqual({
      name: orderPaid.name,
      payload: { orderId: started.orderId },
    });
    // The same event again: received once, handled once.
    expect(
      await inTenant(tenant, (ctx) =>
        receiveStripeEvent(ctx, bus, { stripeEventId: event.id, type: event.type }),
      ),
    ).toBeNull();
    await deliver(tenant, 'checkout.session.async_payment_succeeded', checkoutId ?? '');
    expect(emittedNames().filter((name) => name === orderPaid.name)).toHaveLength(1);
    expect(emittedNames().filter((name) => name === stripeEventReceived.name)).toHaveLength(2);
    expect(await purchased(tenant, started.orderId)).toEqual([
      { courseId, userId: BUYER.userId, paidAt: expect.any(Date) },
    ]);
  });

  it('confirms a paid checkout when the buyer comes back, before Stripe’s event', async () => {
    const { tenant, courseId } = await sellingPlatform();
    const started = await checkout(tenant, courseId);
    expect(started.checkoutSessionId).toBe([...stripe.checkouts.keys()][0]);
    const confirm = () =>
      inTenant(tenant, (ctx) => confirmCheckout(ctx, deps, bus, started.checkoutSessionId));

    await confirm();
    expect(
      await inTenant(tenant, (ctx) => checkoutOrder(ctx, started.checkoutSessionId)),
    ).toMatchObject({
      id: started.orderId,
      status: 'pending',
    });
    stripe.pay(started.checkoutSessionId);
    await confirm();
    await confirm();
    await deliver(tenant, 'checkout.session.completed', started.checkoutSessionId);
    expect(
      await inTenant(tenant, (ctx) => checkoutOrder(ctx, started.checkoutSessionId)),
    ).toMatchObject({
      id: started.orderId,
      status: 'paid',
      buyer: BUYER,
    });
    expect(emittedNames().filter((name) => name === orderPaid.name)).toHaveLength(1);
    // Another platform, or a session that is no order's, finds nothing.
    expect(
      await inTenant(randomUUID(), (ctx) => checkoutOrder(ctx, started.checkoutSessionId)),
    ).toBeNull();
    expect(await inTenant(tenant, (ctx) => checkoutOrder(ctx, 'cs_unknown'))).toBeNull();
    await inTenant(tenant, (ctx) => confirmCheckout(ctx, deps, bus, 'cs_unknown'));
  });

  it('confirms a checkout once when the buyer’s return and Stripe’s event come at the same time', async () => {
    const { tenant, courseId } = await sellingPlatform();
    const started = await checkout(tenant, courseId);
    stripe.pay(started.checkoutSessionId);
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });

    // The first confirmation stays open (not committed) while the second one starts.
    const first = inTenant(tenant, async (ctx) => {
      await confirmCheckout(ctx, deps, bus, started.checkoutSessionId);
      await held;
    });
    await vi.waitFor(() => expect(emittedNames()).toContain(orderPaid.name));
    const second = deliver(tenant, 'checkout.session.completed', started.checkoutSessionId);
    await new Promise((resolve) => setTimeout(resolve, 100));
    release();
    await Promise.all([first, second]);

    expect(emittedNames().filter((name) => name === orderPaid.name)).toHaveLength(1);
    expect(await inTenant(tenant, (ctx) => ctx.em.count(PaymentCharge, {}))).toBe(1);
  });

  it('takes installments by card, ending the plan after the last one', async () => {
    const { tenant, courseId } = await sellingPlatform({ installments: 3 });
    const started = await checkout(tenant, courseId, 3);
    const [checkoutId] = [...stripe.checkouts.keys()];
    expect(stripe.checkouts.get(checkoutId ?? '')?.request).toMatchObject({
      installments: { count: 3, first: 16_568, rest: 16_566 },
      methods: ['card'],
    });
    const paid = stripe.pay(checkoutId ?? '');
    await deliver(tenant, 'checkout.session.completed', checkoutId ?? '');
    const subscriptionId = paid.subscriptionId ?? '';
    // The order's job limits the plan, after the payment is kept: Stripe's answer cannot undo it.
    expect(stripe.subscriptions.get(subscriptionId)?.limit).toBeNull();
    await inTenant(tenant, (ctx) => limitOrderInstallments(ctx, deps, started.orderId));
    await inTenant(tenant, (ctx) => limitOrderInstallments(ctx, deps, started.orderId));
    expect(stripe.subscriptions.get(subscriptionId)?.limit).toBe(3);

    for (let index = 0; index < 2; index += 1) {
      const invoice = stripe.payInvoice(subscriptionId, 16_566);
      await deliver(tenant, 'invoice.paid', invoice.id);
    }
    stripe.endSubscription(subscriptionId);
    await deliver(tenant, 'customer.subscription.deleted', subscriptionId);
    expect(await inTenant(tenant, (ctx) => getOrder(ctx, started.orderId))).toMatchObject({
      status: 'paid',
      paidInstallments: 3,
    });
    expect(emittedNames()).not.toContain(orderCanceled.name);
  });

  it('stops a plan at its last installment when Stripe could not limit it, counting the first one once', async () => {
    const { tenant, courseId } = await sellingPlatform({ installments: 3 });
    const started = await checkout(tenant, courseId, 3);
    const paid = stripe.pay(started.checkoutSessionId);
    // Stripe's session did not name the first payment: the first invoice's event brings it.
    const retrieveCheckout = stripe.retrieveCheckout;
    stripe.retrieveCheckout = async (scope, id) => ({
      ...(await retrieveCheckout(scope, id)),
      paymentIntentId: null,
    });
    await deliver(tenant, 'checkout.session.completed', started.checkoutSessionId);
    stripe.retrieveCheckout = retrieveCheckout;
    const [firstInvoice] = [...stripe.invoices.values()];
    await deliver(tenant, 'invoice.paid', firstInvoice?.id ?? '');
    expect(await inTenant(tenant, (ctx) => getOrder(ctx, started.orderId))).toMatchObject({
      paidInstallments: 1,
    });

    const subscriptionId = paid.subscriptionId ?? '';
    for (let index = 0; index < 2; index += 1) {
      expect(stripe.subscriptions.get(subscriptionId)?.status).toBe('active');
      const invoice = stripe.payInvoice(subscriptionId, 16_566);
      await deliver(tenant, 'invoice.paid', invoice.id);
    }
    expect(stripe.subscriptions.get(subscriptionId)?.status).toBe('canceled');
    await deliver(tenant, 'customer.subscription.deleted', subscriptionId);
    expect(await inTenant(tenant, (ctx) => getOrder(ctx, started.orderId))).toMatchObject({
      status: 'paid',
      paidInstallments: 3,
    });
  });

  it('ends access when an installment plan stops unpaid', async () => {
    const { tenant, courseId } = await sellingPlatform({ installments: 3 });
    const started = await checkout(tenant, courseId, 3);
    const [checkoutId] = [...stripe.checkouts.keys()];
    const paid = stripe.pay(checkoutId ?? '');
    await deliver(tenant, 'checkout.session.completed', checkoutId ?? '');
    stripe.endSubscription(paid.subscriptionId ?? '');

    await deliver(tenant, 'customer.subscription.deleted', paid.subscriptionId ?? '');
    expect(await inTenant(tenant, (ctx) => getOrder(ctx, started.orderId))).toMatchObject({
      status: 'canceled',
      paidInstallments: 1,
    });
    expect(bus.emitted).toContainEqual({
      name: orderCanceled.name,
      payload: { orderId: started.orderId },
    });
    expect(await purchased(tenant, started.orderId)).toEqual([
      { courseId, userId: BUYER.userId, paidAt: null },
    ]);

    // What was paid can still be refunded.
    await inTenant(tenant, (ctx) => refundOrder(ctx, deps, started.orderId));
    expect(stripe.refunds).toEqual([paid.paymentIntentId]);
    const [charge] = [...stripe.charges.values()];
    await deliver(tenant, 'charge.refunded', charge?.id ?? '');
    expect(await inTenant(tenant, (ctx) => getOrder(ctx, started.orderId))).toMatchObject({
      status: 'refunded',
      refunded: 16_568,
    });
  });

  it('refunds an installment plan: the payments first, then the plan stops; it ends refunded', async () => {
    for (const eventsOrder of [
      ['charge.refunded', 'customer.subscription.deleted'],
      ['customer.subscription.deleted', 'charge.refunded'],
    ]) {
      stripe = fakeStripe();
      deps = { gateway: stripe, box, connect: true };
      const { tenant, courseId } = await sellingPlatform({ installments: 3 });
      const started = await checkout(tenant, courseId, 3);
      const paid = stripe.pay(started.checkoutSessionId);
      await deliver(tenant, 'checkout.session.completed', started.checkoutSessionId);
      const subscriptionId = paid.subscriptionId ?? '';

      // Stripe does not answer: nothing changed, and the refund can be tried again.
      const refund = stripe.refund;
      stripe.refund = () => Promise.reject(new StripeUnreachable());
      await expect(
        inTenant(tenant, (ctx) => refundOrder(ctx, deps, started.orderId)),
      ).rejects.toMatchObject({ code: 'stripe-unreachable' });
      stripe.refund = refund;
      expect(stripe.subscriptions.get(subscriptionId)?.status).toBe('active');

      await inTenant(tenant, (ctx) => refundOrder(ctx, deps, started.orderId));
      expect(stripe.subscriptions.get(subscriptionId)?.status).toBe('canceled');
      const charge = [...stripe.charges.values()].find(
        (item) => item.paymentIntentId === paid.paymentIntentId,
      );
      for (const type of eventsOrder) {
        await deliver(
          tenant,
          type,
          type === 'charge.refunded' ? (charge?.id ?? '') : subscriptionId,
        );
      }
      expect(await inTenant(tenant, (ctx) => getOrder(ctx, started.orderId))).toMatchObject({
        status: 'refunded',
        refunded: 16_568,
      });
      expect(await purchased(tenant, started.orderId)).toEqual([
        { courseId, userId: BUYER.userId, paidAt: null },
      ]);
    }
  });

  it('refuses to refund an order with no payment on record', async () => {
    const { tenant, courseId } = await sellingPlatform();
    const started = await checkout(tenant, courseId);
    stripe.pay(started.checkoutSessionId);
    const retrieveCheckout = stripe.retrieveCheckout;
    stripe.retrieveCheckout = async (scope, id) => ({
      ...(await retrieveCheckout(scope, id)),
      paymentIntentId: null,
    });
    await deliver(tenant, 'checkout.session.completed', started.checkoutSessionId);
    stripe.retrieveCheckout = retrieveCheckout;

    await expect(
      inTenant(tenant, (ctx) => refundOrder(ctx, deps, started.orderId)),
    ).rejects.toMatchObject({ code: 'not-refundable' });
  });

  it('starts no order when Stripe does not answer', async () => {
    const { tenant, courseId } = await sellingPlatform();
    const createCheckout = stripe.createCheckout;
    stripe.createCheckout = () => Promise.reject(new StripeUnreachable());
    await expect(checkout(tenant, courseId)).rejects.toMatchObject({ code: 'stripe-unreachable' });
    stripe.createCheckout = createCheckout;
    expect(await inTenant(tenant, ({ em }) => em.count(PaymentOrder, {}))).toBe(0);
    expect((await checkout(tenant, courseId)).number).toBe(1);
  });

  it('refunds an order through Stripe; a refund from the dashboard counts too', async () => {
    const { tenant, courseId } = await sellingPlatform();
    const started = await checkout(tenant, courseId);
    const [checkoutId] = [...stripe.checkouts.keys()];
    const paid = stripe.pay(checkoutId ?? '');
    await deliver(tenant, 'checkout.session.completed', checkoutId ?? '');

    await inTenant(tenant, (ctx) => refundOrder(ctx, deps, started.orderId));
    expect(stripe.refunds).toEqual([paid.paymentIntentId]);
    const [charge] = [...stripe.charges.values()];
    await deliver(tenant, 'charge.refunded', charge?.id ?? '');
    expect(await inTenant(tenant, (ctx) => getOrder(ctx, started.orderId))).toMatchObject({
      status: 'refunded',
      refunded: 49_700,
    });
    expect(bus.emitted).toContainEqual({
      name: orderRefunded.name,
      payload: { orderId: started.orderId },
    });
    await expect(
      inTenant(tenant, (ctx) => refundOrder(ctx, deps, started.orderId)),
    ).rejects.toMatchObject({ code: 'not-refundable' });
    expect(await purchased(tenant, started.orderId)).toEqual([
      { courseId, userId: BUYER.userId, paidAt: null },
    ]);
  });

  it('keeps a course paid while another of the buyer’s orders pays for it', async () => {
    const { tenant, courseId } = await sellingPlatform();
    const first = await paidOrder(tenant, courseId);
    const second = await paidOrder(tenant, courseId);

    await inTenant(tenant, (ctx) => refundOrder(ctx, deps, first.orderId));
    const charge = [...stripe.charges.values()].find(
      (item) => item.paymentIntentId === first.paid.paymentIntentId,
    );
    await deliver(tenant, 'charge.refunded', charge?.id ?? '');
    const order = await inTenant(tenant, (ctx) => getOrder(ctx, second.orderId));
    expect(await purchased(tenant, first.orderId)).toEqual([
      { courseId, userId: BUYER.userId, paidAt: order?.paidAt },
    ]);
  });

  it('counts a refund of one installment as partial, leaving access', async () => {
    const { tenant, courseId } = await sellingPlatform({ installments: 3 });
    const started = await checkout(tenant, courseId, 3);
    const [checkoutId] = [...stripe.checkouts.keys()];
    const paid = stripe.pay(checkoutId ?? '');
    await deliver(tenant, 'checkout.session.completed', checkoutId ?? '');
    const charge = stripe.refundCharge(paid.paymentIntentId ?? '');

    await deliver(tenant, 'charge.refunded', charge.id);
    expect(await inTenant(tenant, (ctx) => getOrder(ctx, started.orderId))).toMatchObject({
      status: 'partially-refunded',
      refunded: 16_568,
    });
    expect(emittedNames()).not.toContain(orderRefunded.name);
    expect(await purchased(tenant, started.orderId)).toEqual([
      { courseId, userId: BUYER.userId, paidAt: expect.any(Date) },
    ]);
  });

  it('cancels the platform’s installment plans when its deletion is scheduled', async () => {
    const { tenant, courseId } = await sellingPlatform({ installments: 3 });
    await checkout(tenant, courseId, 3);
    const [checkoutId] = [...stripe.checkouts.keys()];
    const paid = stripe.pay(checkoutId ?? '');
    await deliver(tenant, 'checkout.session.completed', checkoutId ?? '');

    await inTenant(tenant, (ctx) => cancelPlatformSubscriptions(ctx, deps));
    expect(stripe.subscriptions.get(paid.subscriptionId ?? '')?.status).toBe('canceled');
  });

  it('cancels the other plans when Stripe refuses one (e.g. already cancelled)', async () => {
    const { tenant, courseId } = await sellingPlatform({ installments: 3 });
    const plans: string[] = [];
    for (let index = 0; index < 2; index += 1) {
      const started = await checkout(tenant, courseId, 3);
      plans.push(stripe.pay(started.checkoutSessionId).subscriptionId ?? '');
      await deliver(tenant, 'checkout.session.completed', started.checkoutSessionId);
    }
    const cancelSubscription = stripe.cancelSubscription;
    stripe.cancelSubscription = (scope, id) =>
      id === plans[0] ? Promise.reject(new StripeRefused()) : cancelSubscription(scope, id);

    await inTenant(tenant, (ctx) => cancelPlatformSubscriptions(ctx, deps));
    stripe.cancelSubscription = cancelSubscription;
    expect(stripe.subscriptions.get(plans[1] ?? '')?.status).toBe('canceled');
  });

  it('finds the platform of a connected account for Stripe’s webhook, and nothing else', async () => {
    const { tenant, account } = await sellingPlatform();
    expect(await tenantOfStripeAccount(db.orm, deps, account)).toBe(tenant);
    expect(await tenantOfStripeAccount(db.orm, deps, 'acct_unknown')).toBeNull();
    // An account whose metadata names a platform that does not have it is nobody's.
    stripe.setAccount('acct_forged', { tenantId: tenant });
    expect(await tenantOfStripeAccount(db.orm, deps, 'acct_forged')).toBeNull();
  });

  it('never reaches another platform’s orders', async () => {
    const { tenant, courseId } = await sellingPlatform();
    const started = await checkout(tenant, courseId);
    await inTenant(randomUUID(), async (ctx) => {
      expect(await getOrder(ctx, started.orderId)).toBeNull();
      await expect(refundOrder(ctx, deps, started.orderId)).rejects.toMatchObject({
        code: 'not-found',
      });
    });
    const owner = randomUUID();
    const orderData = () => ({
      number: Math.floor(Math.random() * 1_000_000),
      status: 'pending',
      currency: 'PLN',
      total: 100,
      refunded: 0,
      installments: 1,
      paidInstallments: 0,
      buyerUserId: 'u',
      buyerEmail: 'a@b.c',
      buyerName: 'A',
      checkoutSessionId: null,
      subscriptionId: null,
      paidAt: null,
    });
    const order = await inTenant(owner, async ({ em }) => {
      const row = em.create(PaymentOrder, { tenantId: owner, ...orderData() });
      await em.flush();
      return row.id;
    });
    await expectTenantIsolation({
      orm: db.orm,
      entity: PaymentAccount,
      makeData: () => ({
        mode: 'connect',
        stripeAccountId: null,
        state: 'not-connected',
        methods: [],
        publishableKey: null,
        sealedSecretKey: null,
        sealedWebhookSecret: null,
      }),
    });
    await expectTenantIsolation({ orm: db.orm, entity: PaymentOrder, makeData: orderData });
    await expectTenantIsolation({
      orm: db.orm,
      entity: PaymentOrderItem,
      owner,
      makeData: () => ({ order, kind: 'course', refId: randomUUID(), title: 'x', amount: 1 }),
    });
    await expectTenantIsolation({
      orm: db.orm,
      entity: PaymentCharge,
      owner,
      makeData: () => ({ order, paymentIntentId: `pi_${randomUUID()}`, amount: 1, refunded: 0 }),
    });
    await expectTenantIsolation({
      orm: db.orm,
      entity: PaymentEvent,
      makeData: () => ({ stripeEventId: `evt_${randomUUID()}`, type: 'x', processedAt: null }),
    });
  });
});

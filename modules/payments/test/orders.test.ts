import { randomBytes, randomUUID } from 'node:crypto';
import { withTenant } from '@openeduro/db';
import { createSecretBox, type EventBus, type TenantContext } from '@openeduro/platform';
import { createTestDatabase, expectTenantIsolation, type TestDatabase } from '@openeduro/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PaymentAccount,
  PaymentCharge,
  PaymentEvent,
  PaymentOrder,
  PaymentOrderItem,
  PaymentRefund,
  cancelPlatformSubscriptions,
  checkoutOrder,
  exportOrders,
  confirmCheckout,
  connectStripe,
  getOrder,
  handleStripeEvent,
  limitOrderInstallments,
  orderCanceled,
  orderPaid,
  orderRefunded,
  ordersByIds,
  hasOrdersFor,
  itemPayments,
  paidAtFor,
  paidOrders,
  purchasedItems,
  salesCounts,
  receiveStripeEvent,
  refreshPaymentAccount,
  refundOrder,
  startCheckout,
  stripeEventReceived,
  StripeRefused,
  StripeUnreachable,
  tenantOfStripeAccount,
  type PaymentDeps,
  type SaleItem,
} from '../src/index';
import { fakeStripe, type FakeStripe } from '../src/testing';

let db: TestDatabase;
let stripe: FakeStripe;
let deps: PaymentDeps;
let bus: EventBus & { emitted: { name: string; payload: unknown }[] };
const box = createSecretBox(randomBytes(32));

beforeAll(async () => {
  db = await createTestDatabase({
    entities: [
      PaymentAccount,
      PaymentOrder,
      PaymentOrderItem,
      PaymentCharge,
      PaymentEvent,
      PaymentRefund,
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

/** What each test platform sells: a course, as the app's catalog would give it (ADR 0032). */
const sales = new Map<string, SaleItem>();

const courseItem = (fields: Partial<SaleItem> = {}): SaleItem => ({
  kind: 'course',
  refId: randomUUID(),
  title: 'Pewność siebie',
  amount: 49_700,
  currency: 'PLN',
  installments: null,
  ...fields,
});

/** A platform whose Stripe account takes payments, and a course it sells at a price. */
async function sellingPlatform(price: Partial<SaleItem> = {}) {
  const tenant = randomUUID();
  const item = courseItem(price);
  sales.set(tenant, item);
  await inTenant(tenant, (ctx) =>
    connectStripe(ctx, deps, { email: null, returnUrl: RETURN, refreshUrl: RETURN }),
  );
  const [account] = [...stripe.accounts.keys()];
  stripe.setAccount(account ?? '');
  await inTenant(tenant, (ctx) => refreshPaymentAccount(ctx, deps));
  return { tenant, courseId: item.refId, account: account ?? '' };
}

const checkout = (
  tenant: string,
  _courseId: string,
  installments = 1,
  items: SaleItem[] = [sales.get(tenant) ?? courseItem()],
) =>
  inTenant(tenant, (ctx) =>
    startCheckout(ctx, deps, { items, buyer: BUYER, installments, returnUrl: RETURN }),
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
  inTenant(tenant, (ctx) => purchasedItems(ctx, orderId));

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
      items: [{ name: 'Pewność siebie', amount: 49_700 }],
      email: BUYER.email,
    });
    expect(await inTenant(tenant, (ctx) => getOrder(ctx, started.orderId))).toMatchObject({
      number: 1,
      status: 'pending',
      items: [{ kind: 'course', refId: courseId, title: 'Pewność siebie', amount: 49_700 }],
    });
    expect((await checkout(tenant, courseId)).number).toBe(2);
  });

  it('refuses a checkout the platform cannot take, or a cart that cannot be paid', async () => {
    const { tenant, courseId, account } = await sellingPlatform();
    const course = sales.get(tenant) ?? courseItem();
    const refuse = (items: SaleItem[], installments = 1) =>
      expect(checkout(tenant, courseId, installments, items)).rejects.toMatchObject({
        code: 'not-for-sale',
      });
    await refuse([]);
    // Nothing to pay (free items go without Stripe), one currency per cart, each item once.
    await refuse([courseItem({ amount: 0 })]);
    await refuse([course, courseItem({ kind: 'product', currency: 'EUR' })]);
    await refuse([course, course]);
    // Installments only as the cart allows them.
    await refuse([course], 3);
    await refuse([courseItem({ installments: 3 }), courseItem({ kind: 'product' })], 3);
    await refuse(
      [courseItem({ installments: 3 }), courseItem({ kind: 'product', installments: 6 })],
      6,
    );
    expect(await inTenant(tenant, ({ em }) => em.count(PaymentOrder, {}))).toBe(0);

    stripe.setAccount(account, { chargesEnabled: false, currentlyDue: ['individual.id_number'] });
    await inTenant(tenant, (ctx) => refreshPaymentAccount(ctx, deps));
    await expect(checkout(tenant, courseId)).rejects.toMatchObject({ code: 'not-ready' });
    await expect(checkout(randomUUID(), courseId)).rejects.toMatchObject({ code: 'not-ready' });
  });

  it('sells a cart of several items in one payment, in installments when every item has them', async () => {
    const { tenant } = await sellingPlatform();
    const course = courseItem({ installments: 6 });
    const ebook = courseItem({ kind: 'product', title: 'Ebook', amount: 2_900, installments: 3 });
    const freebie = courseItem({ kind: 'product', title: 'Checklista', amount: 0 });

    const started = await checkout(tenant, '', 1, [course, ebook, freebie]);
    expect(started).toMatchObject({ total: 52_600, currency: 'PLN' });
    const [session] = [...stripe.checkouts.values()];
    expect(session?.request).toMatchObject({
      amount: 52_600,
      installments: null,
      items: [
        { name: 'Pewność siebie', amount: 49_700 },
        { name: 'Ebook', amount: 2_900 },
        { name: 'Checklista', amount: 0 },
      ],
    });
    expect(
      (await inTenant(tenant, (ctx) => getOrder(ctx, started.orderId)))?.items.map(
        ({ kind, refId, amount }) => ({ kind, refId, amount }),
      ),
    ).toEqual([
      { kind: 'course', refId: course.refId, amount: 49_700 },
      { kind: 'product', refId: ebook.refId, amount: 2_900 },
      { kind: 'product', refId: freebie.refId, amount: 0 },
    ]);

    // The smallest count of the cart's items: 3; the free item is paid in none of them.
    const plan = await checkout(tenant, '', 3, [course, ebook]);
    expect([...stripe.checkouts.values()].at(-1)?.request).toMatchObject({
      amount: 52_600,
      installments: { count: 3, first: 17_534, rest: 17_533 },
      methods: ['card'],
    });
    expect(plan.total).toBe(52_600);
    // A free item rides along: it does not take the installments away.
    const withFree = await checkout(tenant, '', 6, [course, freebie]);
    expect(withFree.total).toBe(49_700);
  });

  it("lists who paid for an item, with each paying order's amount (mockup ProductBuyers, ADR 0035)", async () => {
    const { tenant } = await sellingPlatform();
    const course = courseItem();
    const ref = { kind: 'course', refId: course.refId };
    expect(await inTenant(tenant, (ctx) => itemPayments(ctx, ref))).toEqual([]);
    // A checkout never paid is no payment.
    await checkout(tenant, '', 1, [course]);
    const started = await checkout(tenant, '', 1, [course]);
    stripe.pay(started.checkoutSessionId);
    await deliver(tenant, 'checkout.session.completed', started.checkoutSessionId);
    expect(await inTenant(tenant, (ctx) => itemPayments(ctx, ref))).toEqual([
      {
        userId: BUYER.userId,
        orderId: started.orderId,
        amount: course.amount,
        currency: 'PLN',
        paidAt: expect.any(Date),
        givesAccess: true,
      },
    ]);
    // A refund in part that closed the access: still money taken, but nobody pays for the access any more.
    await inTenant(tenant, ({ em }) =>
      em.nativeUpdate(PaymentOrder, { id: started.orderId }, { accessClosed: true }),
    );
    expect(await inTenant(tenant, (ctx) => itemPayments(ctx, ref))).toMatchObject([
      { givesAccess: false },
    ]);
    expect(
      await inTenant(tenant, (ctx) => itemPayments(ctx, { kind: 'course', refId: 'x' })),
    ).toEqual([]);
  });

  it('tells whether any order, of any state, holds an item (ADR 0035: only such items can be deleted)', async () => {
    const { tenant } = await sellingPlatform();
    const course = courseItem();
    const has = (refId: string) =>
      inTenant(tenant, (ctx) => hasOrdersFor(ctx, { kind: 'course', refId }));
    expect(await has(course.refId)).toBe(false);
    // Started and never paid still counts: the order names it.
    await checkout(tenant, '', 1, [course]);
    expect(await has(course.refId)).toBe(true);
    expect(
      await inTenant(tenant, (ctx) => hasOrdersFor(ctx, { kind: 'product', refId: course.refId })),
    ).toBe(false);
    expect(await has('not-an-id')).toBe(false);
  });

  it('says when the buyer last paid for any of some items, counting only orders that still pay', async () => {
    const { tenant } = await sellingPlatform();
    const course = courseItem();
    const bundle = courseItem({ kind: 'product', title: 'Pakiet', amount: 79_700 });
    const paidAt = (refs: { kind: string; refId: string }[]) =>
      inTenant(tenant, (ctx) => paidAtFor(ctx, BUYER.userId, refs));
    expect(await paidAt([{ kind: 'course', refId: course.refId }])).toBeNull();

    const started = await checkout(tenant, '', 1, [bundle]);
    stripe.pay(started.checkoutSessionId);
    await deliver(tenant, 'checkout.session.completed', started.checkoutSessionId);
    const refs = [
      { kind: 'course', refId: course.refId },
      { kind: 'product', refId: bundle.refId },
    ];
    expect(await paidAt(refs)).toEqual(expect.any(Date));
    expect(await paidAt([{ kind: 'course', refId: course.refId }])).toBeNull();
    expect(await inTenant(tenant, (ctx) => paidAtFor(ctx, 'someone-else', refs))).toBeNull();

    await inTenant(tenant, (ctx) => refundOrder(ctx, deps, started.orderId));
    const [charge] = [...stripe.charges.values()];
    await deliver(tenant, 'charge.refunded', charge?.id ?? '');
    expect(await paidAt(refs)).toBeNull();
  });

  it('exports the platform’s orders with their items and payments, and nothing of another platform (ADR 0015)', async () => {
    const { tenant } = await sellingPlatform();
    const course = courseItem();
    const started = await checkout(tenant, '', 1, [course]);
    stripe.pay(started.checkoutSessionId);
    await deliver(tenant, 'checkout.session.completed', started.checkoutSessionId);

    expect(await inTenant(tenant, exportOrders)).toEqual([
      expect.objectContaining({
        id: started.orderId,
        number: 1,
        status: 'paid',
        currency: 'PLN',
        total: 49_700,
        buyer: BUYER,
        items: [
          {
            kind: 'course',
            refId: course.refId,
            title: 'Pewność siebie',
            amount: 49_700,
            discount: 0,
          },
        ],
        charges: [expect.objectContaining({ amount: 49_700, refunded: 0 })],
      }),
    ]);
    expect(await inTenant(randomUUID(), exportOrders)).toEqual([]);
  });

  it('says which items of an order are paid for, and counts each item’s sales', async () => {
    const { tenant } = await sellingPlatform();
    const course = courseItem();
    const ebook = courseItem({ kind: 'product', title: 'Ebook', amount: 2_900 });
    const started = await checkout(tenant, '', 1, [course, ebook]);
    stripe.pay(started.checkoutSessionId);
    await deliver(tenant, 'checkout.session.completed', started.checkoutSessionId);
    await checkout(tenant, '', 1, [ebook]);

    expect(await purchased(tenant, started.orderId)).toEqual([
      { kind: 'course', refId: course.refId, userId: BUYER.userId, paidAt: expect.any(Date) },
      { kind: 'product', refId: ebook.refId, userId: BUYER.userId, paidAt: expect.any(Date) },
    ]);
    const counts = await inTenant(tenant, (ctx) =>
      salesCounts(ctx, [
        { kind: 'course', refId: course.refId },
        { kind: 'product', refId: ebook.refId },
        { kind: 'product', refId: randomUUID() },
      ]),
    );
    // Only paid orders count: the second checkout is not paid.
    expect(counts).toEqual([1, 1, 0]);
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
      { kind: 'course', refId: courseId, userId: BUYER.userId, paidAt: expect.any(Date) },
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
      { kind: 'course', refId: courseId, userId: BUYER.userId, paidAt: null },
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
        { kind: 'course', refId: courseId, userId: BUYER.userId, paidAt: null },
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
      { kind: 'course', refId: courseId, userId: BUYER.userId, paidAt: null },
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
      { kind: 'course', refId: courseId, userId: BUYER.userId, paidAt: order?.paidAt },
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
    // ADR 0033: invoicing corrects the invoice by what was refunded, so a partial refund is announced too.
    expect(bus.emitted).toContainEqual({
      name: orderRefunded.name,
      payload: { orderId: started.orderId },
    });
    expect(await purchased(tenant, started.orderId)).toEqual([
      { kind: 'course', refId: courseId, userId: BUYER.userId, paidAt: expect.any(Date) },
    ]);
  });

  it('announces every refund of an order, in part or whole, from the dashboard too (ADR 0033)', async () => {
    const { tenant, courseId } = await sellingPlatform();
    const { orderId, paid } = await paidOrder(tenant, courseId);
    const refundedEvents = () =>
      bus.emitted.filter(({ name }) => name === orderRefunded.name).map(({ payload }) => payload);

    // A part of the payment refunded in Stripe's dashboard.
    const charge = stripe.refundCharge(paid.paymentIntentId ?? '', 10_000);
    await deliver(tenant, 'charge.refunded', charge.id);
    expect(await inTenant(tenant, (ctx) => getOrder(ctx, orderId))).toMatchObject({
      status: 'partially-refunded',
      refunded: 10_000,
    });
    expect(refundedEvents()).toEqual([{ orderId }]);

    // Stripe tells again without a new refund: nothing more to announce.
    await deliver(tenant, 'charge.refunded', charge.id);
    expect(refundedEvents()).toEqual([{ orderId }]);

    // Another part, then the rest: each is announced; the whole refund as before.
    stripe.refundCharge(paid.paymentIntentId ?? '', 20_000);
    await deliver(tenant, 'charge.refunded', charge.id);
    stripe.refundCharge(paid.paymentIntentId ?? '');
    await deliver(tenant, 'charge.refunded', charge.id);
    expect(await inTenant(tenant, (ctx) => getOrder(ctx, orderId))).toMatchObject({
      status: 'refunded',
      refunded: 49_700,
    });
    expect(refundedEvents()).toEqual([{ orderId }, { orderId }, { orderId }]);
  });

  it('lists the orders paid in a period, with their items, for invoicing’s records (ADR 0033)', async () => {
    const { tenant, courseId } = await sellingPlatform();
    const first = await paidOrder(tenant, courseId);
    const second = await paidOrder(tenant, courseId);
    await checkout(tenant, courseId); // never paid
    const charge = stripe.refundCharge(second.paid.paymentIntentId ?? '', 7_000);
    await deliver(tenant, 'charge.refunded', charge.id);
    // Paid long ago: outside the period.
    const old = await paidOrder(tenant, courseId);
    await inTenant(tenant, async ({ em }) => {
      const row = await em.findOneOrFail(PaymentOrder, { id: old.orderId });
      row.paidAt = new Date('2020-01-01T10:00:00Z');
      await em.flush();
    });

    const from = new Date(Date.now() - 60 * 60 * 1000);
    const to = new Date(Date.now() + 60 * 60 * 1000);
    const orders = await inTenant(tenant, (ctx) => paidOrders(ctx, { from, to }));
    expect(orders.map((order) => order.id)).toEqual([first.orderId, second.orderId]);
    expect(orders[1]).toMatchObject({
      number: second.number,
      status: 'partially-refunded',
      currency: 'PLN',
      total: 49_700,
      refunded: 7_000,
      paidAt: expect.any(Date),
      buyer: BUYER,
      items: [
        { kind: 'course', refId: courseId, title: 'Pewność siebie', amount: 49_700, discount: 0 },
      ],
    });
    expect(await inTenant(randomUUID(), (ctx) => paidOrders(ctx, { from, to }))).toEqual([]);
    // The end of the period is not in it.
    expect(
      await inTenant(tenant, (ctx) =>
        paidOrders(ctx, { from: new Date('2019-01-01'), to: new Date('2020-01-01T10:00:00Z') }),
      ),
    ).toEqual([]);
  });

  it('reads many orders at once by their ids, with their items, for invoicing’s lists (ADR 0033)', async () => {
    const { tenant, courseId } = await sellingPlatform();
    const first = await paidOrder(tenant, courseId);
    const second = await paidOrder(tenant, courseId);
    const orders = await inTenant(tenant, (ctx) =>
      ordersByIds(ctx, [second.orderId, first.orderId, randomUUID(), 'not-an-id']),
    );
    expect([...orders.keys()].sort()).toEqual([first.orderId, second.orderId].sort());
    expect(orders.get(first.orderId)).toEqual(
      await inTenant(tenant, (ctx) => getOrder(ctx, first.orderId)),
    );
    expect(orders.get(second.orderId)?.items).toEqual([
      { kind: 'course', refId: courseId, title: 'Pewność siebie', amount: 49_700, discount: 0 },
    ]);
    expect(await inTenant(tenant, (ctx) => ordersByIds(ctx, []))).toEqual(new Map());
    // Another platform's orders are not found.
    expect(await inTenant(randomUUID(), (ctx) => ordersByIds(ctx, [first.orderId]))).toEqual(
      new Map(),
    );
  });

  it('lists at most as many paid orders as asked, the earliest paid first (ADR 0033)', async () => {
    const { tenant, courseId } = await sellingPlatform();
    const first = await paidOrder(tenant, courseId);
    await paidOrder(tenant, courseId);
    const from = new Date(Date.now() - 60 * 60 * 1000);
    const to = new Date(Date.now() + 60 * 60 * 1000);
    const orders = await inTenant(tenant, (ctx) => paidOrders(ctx, { from, to, limit: 1 }));
    expect(orders.map((order) => order.id)).toEqual([first.orderId]);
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

  it('charges each item less its discount and keeps the discount and the coupon code with the order (ADR 0034)', async () => {
    const { tenant } = await sellingPlatform();
    const course = courseItem({ installments: 3, discount: 9_940 });
    const ebook = courseItem({
      kind: 'product',
      title: 'Ebook',
      amount: 2_900,
      installments: 3,
      discount: 580,
    });

    const started = await inTenant(tenant, (ctx) =>
      startCheckout(ctx, deps, {
        items: [course, ebook],
        buyer: BUYER,
        installments: 3,
        returnUrl: RETURN,
        couponCode: 'WIOSNA20',
      }),
    );
    // Stripe gets the lowered lines, and the installments split what is left (before the split, D2).
    expect(started).toMatchObject({ total: 42_080, paid: false });
    expect([...stripe.checkouts.values()].at(-1)?.request).toMatchObject({
      amount: 42_080,
      items: [
        { name: 'Pewność siebie', amount: 39_760 },
        { name: 'Ebook', amount: 2_320 },
      ],
      installments: { count: 3, first: 14_028, rest: 14_026 },
    });
    // `amount` is what the item costs in the order, `discount` what was taken off its price.
    expect(await inTenant(tenant, (ctx) => getOrder(ctx, started.orderId))).toMatchObject({
      total: 42_080,
      couponCode: 'WIOSNA20',
      items: [
        { kind: 'course', refId: course.refId, amount: 39_760, discount: 9_940 },
        { kind: 'product', refId: ebook.refId, amount: 2_320, discount: 580 },
      ],
    });
    // Without a coupon: no code, and nothing taken off.
    const plain = await checkout(tenant, '', 1, [courseItem()]);
    expect(await inTenant(tenant, (ctx) => getOrder(ctx, plain.orderId))).toMatchObject({
      couponCode: null,
      items: [{ amount: 49_700, discount: 0 }],
    });
  });

  it('refuses a discount larger than the item’s price', async () => {
    const { tenant } = await sellingPlatform();
    await expect(
      checkout(tenant, '', 1, [courseItem({ amount: 1_000, discount: 1_001 })]),
    ).rejects.toThrow();
    await expect(checkout(tenant, '', 1, [courseItem({ discount: -1 })])).rejects.toThrow();
    expect(await inTenant(tenant, ({ em }) => em.count(PaymentOrder, {}))).toBe(0);
  });

  it('pays an order discounted to nothing at once, without Stripe, and says so like a paid one (D3)', async () => {
    const { tenant } = await sellingPlatform();
    const course = courseItem({ installments: 6, discount: 49_700 });
    const freebie = courseItem({ kind: 'product', title: 'Checklista', amount: 0 });
    const checkoutsBefore = stripe.checkouts.size;

    const started = await inTenant(tenant, (ctx) =>
      startCheckout(
        ctx,
        deps,
        {
          items: [course, freebie],
          buyer: BUYER,
          installments: 6,
          returnUrl: RETURN,
          couponCode: 'GRATIS',
        },
        bus,
      ),
    );
    expect(stripe.checkouts.size).toBe(checkoutsBefore);
    expect(started).toMatchObject({ total: 0, paid: true, clientSecret: '' });
    // The ThankYou page finds it by its session id like any other order, never guessed.
    expect(started.checkoutSessionId).toMatch(/^cs_free_[0-9a-f]{48}$/);
    expect(
      await inTenant(tenant, (ctx) => checkoutOrder(ctx, started.checkoutSessionId)),
    ).toMatchObject({
      id: started.orderId,
      status: 'paid',
      total: 0,
      installments: 1,
      paidInstallments: 1,
      couponCode: 'GRATIS',
      paidAt: expect.any(Date),
      items: [
        { kind: 'course', amount: 0, discount: 49_700 },
        { kind: 'product', amount: 0, discount: 0 },
      ],
    });
    expect(bus.emitted).toContainEqual({
      name: orderPaid.name,
      payload: { orderId: started.orderId },
    });
    expect(await purchased(tenant, started.orderId)).toEqual([
      { kind: 'course', refId: course.refId, userId: BUYER.userId, paidAt: expect.any(Date) },
      { kind: 'product', refId: freebie.refId, userId: BUYER.userId, paidAt: expect.any(Date) },
    ]);
    // Nothing was paid: nothing to refund.
    await expect(
      inTenant(tenant, (ctx) => refundOrder(ctx, deps, started.orderId)),
    ).rejects.toMatchObject({
      code: 'not-refundable',
    });
  });

  it('needs the event bus for an order discounted to nothing, and still refuses a cart free from the start', async () => {
    const { tenant } = await sellingPlatform();
    await expect(checkout(tenant, '', 1, [courseItem({ discount: 49_700 })])).rejects.toThrow();
    await expect(
      inTenant(tenant, (ctx) =>
        startCheckout(
          ctx,
          deps,
          { items: [courseItem({ amount: 0 })], buyer: BUYER, installments: 1, returnUrl: RETURN },
          bus,
        ),
      ),
    ).rejects.toMatchObject({ code: 'not-for-sale' });
    expect(await inTenant(tenant, ({ em }) => em.count(PaymentOrder, {}))).toBe(0);
  });

  it('pays an order discounted to nothing on a platform that cannot take payments', async () => {
    const tenant = randomUUID();
    const started = await inTenant(tenant, (ctx) =>
      startCheckout(
        ctx,
        deps,
        {
          items: [courseItem({ discount: 49_700 })],
          buyer: BUYER,
          installments: 1,
          returnUrl: RETURN,
          couponCode: 'GRATIS',
        },
        bus,
      ),
    );
    expect(started).toMatchObject({ paid: true, total: 0, stripeAccount: null });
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

import { describe, expect, it } from 'vitest';
import {
  PaymentCharge,
  getOrder,
  listOrders,
  orderPayments,
  revenueSince,
  spentByBuyers,
  type OrderListQuery,
} from '../src/index';
import { paymentsHarness, saleItem } from './harness';

const h = paymentsHarness();

const DAY_MS = 24 * 60 * 60 * 1000;

describe('abandoned and failed checkouts (ADR 0037)', () => {
  it('moves an abandoned checkout to expired, announcing nothing', async () => {
    const tenant = await h.sellingPlatform();
    const started = await h.checkout(tenant);
    h.stripe.expire(started.checkoutSessionId);
    await h.deliver(tenant, 'checkout.session.expired', started.checkoutSessionId);
    expect(await h.inTenant(tenant, (ctx) => getOrder(ctx, started.orderId))).toMatchObject({
      status: 'expired',
    });
    expect(await h.inTenant(tenant, (ctx) => orderPayments(ctx, started.orderId))).toMatchObject({
      endedAt: expect.any(Date),
      refundable: 0,
    });
    expect(h.bus.emitted.map(({ name }) => name)).toEqual(['payments.stripe-event-received']);
  });

  it('keeps a paid order paid whatever Stripe says of its session later', async () => {
    const tenant = await h.sellingPlatform();
    const { orderId, checkoutSessionId } = await h.paidOrder(tenant);
    await h.deliver(tenant, 'checkout.session.expired', checkoutSessionId);
    await h.deliver(tenant, 'checkout.session.async_payment_failed', checkoutSessionId);
    expect(await h.inTenant(tenant, (ctx) => getOrder(ctx, orderId))).toMatchObject({
      status: 'paid',
    });
  });

  it('moves a checkout whose delayed payment failed to failed', async () => {
    const tenant = await h.sellingPlatform();
    const started = await h.checkout(tenant);
    h.stripe.fail(started.checkoutSessionId);
    await h.deliver(tenant, 'checkout.session.async_payment_failed', started.checkoutSessionId);
    expect(await h.inTenant(tenant, (ctx) => getOrder(ctx, started.orderId))).toMatchObject({
      status: 'failed',
    });
    // A session still open is not abandoned: Stripe's word is read again.
    const open = await h.checkout(tenant);
    await h.deliver(tenant, 'checkout.session.expired', open.checkoutSessionId);
    expect(await h.inTenant(tenant, (ctx) => getOrder(ctx, open.orderId))).toMatchObject({
      status: 'pending',
    });
    expect(h.bus.emitted.map(({ name }) => name)).toEqual([
      'payments.stripe-event-received',
      'payments.stripe-event-received',
    ]);
  });
});

describe('payment method (ADR 0037)', () => {
  it('keeps how the order was paid', async () => {
    const tenant = await h.sellingPlatform();
    const blik = await h.paidOrder(tenant, { method: 'blik' });
    const card = await h.paidOrder(tenant);
    const pending = await h.checkout(tenant);
    const methodOf = async (orderId: string) =>
      (await h.inTenant(tenant, (ctx) => getOrder(ctx, orderId)))?.method;
    expect(await methodOf(blik.orderId)).toBe('blik');
    expect(await methodOf(card.orderId)).toBe('card');
    expect(await methodOf(pending.orderId)).toBeNull();
  });
});

describe('orders list (ADR 0037)', () => {
  /** A platform with one order in each state, numbered 1–6 in this order. */
  async function platformWithOrders() {
    const tenant = await h.sellingPlatform();
    await h.paidOrder(tenant, {
      items: [saleItem({ title: 'Pewność siebie' })],
      buyer: { userId: 'u-1', email: 'marta@example.com', name: 'Marta Nowak' },
    });
    await h.checkout(tenant, {
      items: [saleItem({ title: 'Ebook o stresie', kind: 'product' })],
      buyer: { userId: 'u-2', email: 'jan@example.com', name: 'Jan Kowalski' },
    });
    const expired = await h.checkout(tenant);
    h.stripe.expire(expired.checkoutSessionId);
    await h.deliver(tenant, 'checkout.session.expired', expired.checkoutSessionId);
    const failed = await h.checkout(tenant);
    h.stripe.fail(failed.checkoutSessionId);
    await h.deliver(tenant, 'checkout.session.async_payment_failed', failed.checkoutSessionId);
    const refunded = await h.paidOrder(tenant);
    h.stripe.refundCharge(refunded.paid.paymentIntentId ?? '');
    await h.deliver(tenant, 'charge.refunded', h.chargeOf(refunded.paid.paymentIntentId));
    const partial = await h.paidOrder(tenant);
    h.stripe.refundCharge(partial.paid.paymentIntentId ?? '', 1_000);
    await h.deliver(tenant, 'charge.refunded', h.chargeOf(partial.paid.paymentIntentId));
    return tenant;
  }

  const numbers = async (tenant: string, query: OrderListQuery) => {
    const list = await h.inTenant(tenant, (ctx) => listOrders(ctx, query));
    return { total: list.total, numbers: list.orders.map((item) => item.number) };
  };

  it('lists orders newest first by tab, leaving abandoned checkouts out', async () => {
    const tenant = await platformWithOrders();
    expect(await numbers(tenant, {})).toEqual({ total: 5, numbers: [6, 5, 4, 2, 1] });
    expect(await numbers(tenant, { tab: 'paid' })).toEqual({ total: 1, numbers: [1] });
    expect(await numbers(tenant, { tab: 'pending' })).toEqual({ total: 1, numbers: [2] });
    expect(await numbers(tenant, { tab: 'failed' })).toEqual({ total: 1, numbers: [4] });
    expect(await numbers(tenant, { tab: 'refunded' })).toEqual({ total: 2, numbers: [6, 5] });
  });

  it('searches by number, buyer and item, and pages', async () => {
    const tenant = await platformWithOrders();
    expect(await numbers(tenant, { query: '2' })).toEqual({ total: 1, numbers: [2] });
    expect(await numbers(tenant, { query: '#1' })).toEqual({ total: 1, numbers: [1] });
    expect(await numbers(tenant, { query: 'KOWAL' })).toEqual({ total: 1, numbers: [2] });
    expect(await numbers(tenant, { query: 'marta@' })).toMatchObject({ total: 4 });
    expect(await numbers(tenant, { query: 'stresie' })).toEqual({ total: 1, numbers: [2] });
    // Wildcards are plain text.
    expect(await numbers(tenant, { query: '%' })).toEqual({ total: 0, numbers: [] });
    expect(await numbers(tenant, { query: 'kowal', tab: 'paid' })).toEqual({
      total: 0,
      numbers: [],
    });
    expect(await numbers(tenant, { page: 2, pageSize: 2 })).toEqual({ total: 5, numbers: [4, 2] });
    expect(await numbers(tenant, { page: 9, pageSize: 2 })).toEqual({ total: 5, numbers: [] });
  });

  it('gives each order with its items, buyer and method', async () => {
    const tenant = await platformWithOrders();
    const { orders } = await h.inTenant(tenant, (ctx) => listOrders(ctx, { tab: 'paid' }));
    expect(orders).toMatchObject([
      {
        number: 1,
        status: 'paid',
        total: 49_700,
        method: 'card',
        buyer: { name: 'Marta Nowak', email: 'marta@example.com' },
        items: [{ title: 'Pewność siebie' }],
      },
    ]);
  });
});

describe('revenue (ADR 0037)', () => {
  it('sums the last days’ payments less their refunds, per currency', async () => {
    const tenant = await h.sellingPlatform();
    await h.paidOrder(tenant);
    const partial = await h.paidOrder(tenant);
    h.stripe.refundCharge(partial.paid.paymentIntentId ?? '', 10_000);
    await h.deliver(tenant, 'charge.refunded', h.chargeOf(partial.paid.paymentIntentId));
    await h.paidOrder(tenant, { items: [saleItem({ currency: 'EUR', amount: 9_900 })] });
    const old = await h.paidOrder(tenant);
    await h.inTenant(tenant, async ({ em }) => {
      const charge = await em.findOneOrFail(PaymentCharge, {
        paymentIntentId: old.paid.paymentIntentId ?? '',
      });
      charge.createdAt = new Date(Date.now() - 40 * DAY_MS);
      await em.flush();
    });

    const since = new Date(Date.now() - 30 * DAY_MS);
    expect(await h.inTenant(tenant, (ctx) => revenueSince(ctx, since))).toEqual([
      { currency: 'EUR', amount: 9_900 },
      { currency: 'PLN', amount: 89_400 },
    ]);
  });
});

describe('order payments (ADR 0037)', () => {
  it('gives the order’s payments for its history', async () => {
    const tenant = await h.sellingPlatform();
    const items = [saleItem({ installments: 3 })];
    const { orderId, paid } = await h.paidOrder(tenant, { items, installments: 3 });
    const second = h.stripe.payInvoice(paid.subscriptionId ?? '', 16_566);
    await h.deliver(tenant, 'invoice.paid', second.id);
    expect(await h.inTenant(tenant, (ctx) => orderPayments(ctx, orderId))).toEqual({
      charges: [
        {
          paymentIntentId: paid.paymentIntentId,
          amount: 16_568,
          refunded: 0,
          createdAt: expect.any(Date),
        },
        {
          paymentIntentId: second.paymentIntentId,
          amount: 16_566,
          refunded: 0,
          createdAt: expect.any(Date),
        },
      ],
      disputes: [],
      refunds: [],
      refundable: 33_134,
      endedAt: null,
    });
  });
});

describe("a student's orders and money (ADR 0038)", () => {
  const marta = { userId: 'u-marta', email: 'marta@example.com', name: 'Marta Nowak' };
  const jan = { userId: 'u-jan', email: 'jan@example.com', name: 'Jan Kowalski' };

  it("lists one buyer's orders, newest first, without abandoned checkouts", async () => {
    const tenant = await h.sellingPlatform();
    await h.paidOrder(tenant, { buyer: marta });
    await h.paidOrder(tenant, { buyer: jan });
    await h.checkout(tenant, { buyer: marta });
    const expired = await h.checkout(tenant, { buyer: marta });
    h.stripe.expire(expired.checkoutSessionId);
    await h.deliver(tenant, 'checkout.session.expired', expired.checkoutSessionId);

    const list = await h.inTenant(tenant, (ctx) => listOrders(ctx, { buyerUserId: marta.userId }));

    expect(list.total).toBe(2);
    expect(list.orders.map((order) => order.number)).toEqual([3, 1]);
  });

  it('adds up what each buyer paid less refunds, per currency', async () => {
    const tenant = await h.sellingPlatform();
    const first = await h.paidOrder(tenant, { buyer: marta });
    await h.paidOrder(tenant, { buyer: marta, items: [saleItem({ amount: 4_900 })] });
    await h.paidOrder(tenant, {
      buyer: marta,
      items: [saleItem({ amount: 2_000, currency: 'EUR' })],
    });
    await h.checkout(tenant, { buyer: jan });
    h.stripe.refundCharge(first.paid.paymentIntentId ?? '', 9_700);
    await h.deliver(tenant, 'charge.refunded', h.chargeOf(first.paid.paymentIntentId));

    const spent = await h.inTenant(tenant, (ctx) => spentByBuyers(ctx, [marta.userId, jan.userId]));

    expect(spent).toEqual(
      new Map([
        [
          marta.userId,
          [
            { currency: 'EUR', amount: 2_000 },
            { currency: 'PLN', amount: 44_900 },
          ],
        ],
      ]),
    );
    expect(await h.inTenant(tenant, (ctx) => spentByBuyers(ctx, []))).toEqual(new Map());
    const other = await h.sellingPlatform();
    expect(await h.inTenant(other, (ctx) => spentByBuyers(ctx, [marta.userId]))).toEqual(new Map());
  });
});

import { describe, expect, it } from 'vitest';
import {
  PaymentOrder,
  abandonCheckout,
  getOrder,
  orderPayments,
  purchasedItems,
  refundOrder,
  revenueSince,
  spentByBuyers,
} from '../src/index';
import { BUYER, paymentsHarness, saleItem } from './harness';

// ADR 0048: a payment disputed at the buyer's bank. The order follows Stripe's disputes; only a lost one closes access.

const h = paymentsHarness();

async function disputedOrder(options: Parameters<typeof h.paidOrder>[1] = {}) {
  const tenant = await h.sellingPlatform();
  const placed = await h.paidOrder(tenant, options);
  const paymentIntentId = placed.paid.paymentIntentId ?? '';
  const dispute = async (
    state: 'inquiry' | 'open' | 'lost' | 'closed',
    type = 'charge.dispute.updated',
    amount?: number,
  ) => h.deliver(tenant, type, h.stripe.dispute(paymentIntentId, state, amount));
  const read = () =>
    h.inTenant(tenant, async (ctx) => ({
      order: await getOrder(ctx, placed.orderId),
      payments: await orderPayments(ctx, placed.orderId),
      opened: (await purchasedItems(ctx, placed.orderId)).every((item) => item.paidAt !== null),
      revenue: await revenueSince(ctx, new Date(0)),
      spent: (await spentByBuyers(ctx, [BUYER.userId])).get(BUYER.userId),
    }));
  const accessEvents = () =>
    h.bus.emitted.filter(({ name }) => name === 'payments.access-changed').length;
  return { ...placed, tenant, dispute, read, accessEvents };
}

describe('a disputed payment', () => {
  it('shows an open dispute, keeps the access and holds the money back from refunds', async () => {
    const { tenant, orderId, dispute, read, accessEvents } = await disputedOrder();
    await dispute('open', 'charge.dispute.created');

    const { order, payments, opened, revenue } = await read();
    expect(order).toMatchObject({ status: 'paid', disputeLostAt: null });
    expect(payments).toMatchObject({
      refundable: 0,
      disputes: [{ amount: 49_700, state: 'open', createdAt: expect.any(Date) }],
    });
    expect(opened).toBe(true);
    expect(revenue).toEqual([{ currency: 'PLN', amount: 49_700 }]);
    expect(accessEvents()).toBe(0);
    await expect(
      h.inTenant(tenant, (ctx) => refundOrder(ctx, h.deps, orderId)),
    ).rejects.toMatchObject({ code: 'not-refundable' });
  });

  it('lets the creator refund while the bank only asks', async () => {
    const { dispute, read } = await disputedOrder();
    await dispute('inquiry', 'charge.dispute.created');

    expect((await read()).payments).toMatchObject({
      refundable: 49_700,
      disputes: [{ state: 'inquiry' }],
    });
  });

  it('closes the access and takes the money off the revenue once it is lost', async () => {
    const { dispute, read, accessEvents } = await disputedOrder();
    await dispute('open', 'charge.dispute.created');
    await dispute('lost', 'charge.dispute.closed');
    // Stripe delivers again, or in another order: nothing more happens.
    await dispute('lost', 'charge.dispute.updated');

    const { order, payments, opened, revenue, spent } = await read();
    expect(order).toMatchObject({ status: 'paid', refunded: 0, disputeLostAt: expect.any(Date) });
    expect(payments).toMatchObject({ refundable: 0, disputes: [{ state: 'lost' }] });
    expect(opened).toBe(false);
    expect(revenue).toEqual([{ currency: 'PLN', amount: 0 }]);
    expect(spent).toEqual([{ currency: 'PLN', amount: 0 }]);
    expect(accessEvents()).toBe(1);
  });

  it('keeps what another paid order gives', async () => {
    const item = saleItem();
    const { tenant, dispute, read } = await disputedOrder({ items: [item] });
    await h.paidOrder(tenant, { items: [item] });
    await dispute('lost', 'charge.dispute.closed');

    expect((await read()).opened).toBe(true);
  });

  it('changes nothing when it is won, and gives everything back when a lost one is won after all', async () => {
    const { dispute, read, accessEvents } = await disputedOrder();
    await dispute('open', 'charge.dispute.created');
    await dispute('closed', 'charge.dispute.closed');
    expect(await read()).toMatchObject({ opened: true, payments: { refundable: 49_700 } });
    expect(accessEvents()).toBe(0);

    await dispute('lost', 'charge.dispute.closed');
    expect((await read()).opened).toBe(false);
    await dispute('closed', 'charge.dispute.updated');
    expect(await read()).toMatchObject({
      opened: true,
      order: { disputeLostAt: null },
      revenue: [{ amount: 49_700 }],
    });
    expect(accessEvents()).toBe(2);
  });

  it('never counts more than the payment, also when part of it was refunded', async () => {
    const { tenant, paid, dispute, read } = await disputedOrder();
    h.stripe.refundCharge(paid.paymentIntentId ?? '', 10_000);
    await h.deliver(tenant, 'charge.refunded', h.chargeOf(paid.paymentIntentId));
    await dispute('lost', 'charge.dispute.closed', 60_000);

    expect((await read()).revenue).toEqual([{ currency: 'PLN', amount: 0 }]);
  });

  it('stops the unpaid installments of a plan once a payment of it is lost', async () => {
    const { tenant, paid, dispute, read } = await disputedOrder({
      items: [saleItem({ installments: 3 })],
      installments: 3,
    });
    const subscriptionId = paid.subscriptionId ?? '';
    const waiting = h.stripe.failInvoice(subscriptionId, 16_566);
    await dispute('open', 'charge.dispute.created');
    expect(h.stripe.subscriptions.get(subscriptionId)?.status).toBe('active');

    await dispute('lost', 'charge.dispute.closed');
    expect(h.stripe.subscriptions.get(subscriptionId)?.status).toBe('canceled');
    expect(h.stripe.invoices.get(waiting.id)?.open).toBe(false);
    await h.deliver(tenant, 'customer.subscription.deleted', subscriptionId);
    expect(await read()).toMatchObject({
      opened: false,
      order: { status: 'canceled', canceledBy: 'dispute' },
    });
  });

  it('is seen when its event came before the payment was recorded', async () => {
    const tenant = await h.sellingPlatform();
    const started = await h.checkout(tenant);
    const paid = h.stripe.pay(started.checkoutSessionId);
    const early = h.stripe.dispute(paid.paymentIntentId ?? '', 'open');
    await h.deliver(tenant, 'charge.dispute.created', early);
    await h.deliver(tenant, 'checkout.session.completed', started.checkoutSessionId);

    const payments = await h.inTenant(tenant, (ctx) => orderPayments(ctx, started.orderId));
    expect(payments).toMatchObject({ refundable: 0, disputes: [{ state: 'open' }] });
  });

  it('closes the access with a refund of everything a dispute leaves', async () => {
    const { tenant, orderId, dispute, read } = await disputedOrder();
    await dispute('open', 'charge.dispute.created', 20_000);
    await h.inTenant(tenant, (ctx) => refundOrder(ctx, h.deps, orderId));

    expect(await read()).toMatchObject({ opened: false, order: { accessClosed: true } });
  });

  it('ignores a dispute of a payment the platform does not know', async () => {
    const { tenant, read } = await disputedOrder();
    const other = await h.sellingPlatform();
    const foreign = await h.paidOrder(other);
    await h.deliver(
      tenant,
      'charge.dispute.closed',
      h.stripe.dispute(foreign.paid.paymentIntentId ?? '', 'lost'),
    );

    expect((await read()).opened).toBe(true);
  });
});

describe('giving up an unpaid checkout', () => {
  const abandon = (tenant: string, orderId: string) =>
    h.inTenant(tenant, async (ctx) => {
      const given = await abandonCheckout(ctx, h.deps, orderId);
      return given ? given.close() : null;
    });
  const statusOf = (tenant: string, orderId: string) =>
    h.inTenant(tenant, async ({ em }) => (await em.findOneOrFail(PaymentOrder, orderId)).status);

  it('expires the order and its session, so nobody can pay it any more', async () => {
    const tenant = await h.sellingPlatform();
    const started = await h.checkout(tenant);

    expect(await abandon(tenant, started.orderId)).toBe(true);
    expect(h.stripe.checkouts.get(started.checkoutSessionId)?.view.status).toBe('expired');
    expect(await statusOf(tenant, started.orderId)).toBe('expired');
    // Asked again (or Stripe expired it before): still given up.
    expect(await abandon(tenant, started.orderId)).toBe(true);
  });

  it('leaves a paid order and a payment on its way alone', async () => {
    const tenant = await h.sellingPlatform();
    const paid = await h.paidOrder(tenant);
    expect(await abandon(tenant, paid.orderId)).toBeNull();

    // Paid, but Stripe's event has not arrived yet.
    const early = await h.checkout(tenant);
    h.stripe.pay(early.checkoutSessionId);
    expect(await abandon(tenant, early.orderId)).toBeNull();
    // A delayed payment (Przelewy24): complete, not paid yet.
    const delayed = await h.checkout(tenant);
    h.stripe.fail(delayed.checkoutSessionId);
    expect(await abandon(tenant, delayed.orderId)).toBeNull();
    expect(await statusOf(tenant, delayed.orderId)).toBe('pending');
  });

  it('says so when the order is paid before its session is closed', async () => {
    const tenant = await h.sellingPlatform();
    const started = await h.checkout(tenant);
    const closed = await h.inTenant(tenant, async (ctx) => {
      const given = await abandonCheckout(ctx, h.deps, started.orderId);
      h.stripe.pay(started.checkoutSessionId);
      return given?.close();
    });
    expect(closed).toBe(false);
  });

  it('leaves an order alone whose session Stripe does not know', async () => {
    const tenant = await h.sellingPlatform();
    const started = await h.checkout(tenant);
    h.stripe.checkouts.delete(started.checkoutSessionId);
    expect(await abandon(tenant, started.orderId)).toBeNull();
    expect(await statusOf(tenant, started.orderId)).toBe('pending');
  });
});

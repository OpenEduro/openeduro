import { randomUUID } from 'node:crypto';
import { expectTenantIsolation } from '@openeduro/testing';
import { describe, expect, it } from 'vitest';
import {
  PaymentOrder,
  PaymentRefund,
  StripeUnreachable,
  accessChanged,
  cancelPlan,
  getOrder,
  markRefundNotified,
  orderPayments,
  orderRefunded,
  paidAtFor,
  purchasedItems,
  refundOrder,
  refundsToNotify,
  type RefundInput,
} from '../src/index';
import { BUYER, paymentsHarness, saleItem } from './harness';

const h = paymentsHarness();

const refund = (tenant: string, orderId: string, input: RefundInput) =>
  h.inTenant(tenant, (ctx) => refundOrder(ctx, h.deps, orderId, input));
const payments = (tenant: string, orderId: string) =>
  h.inTenant(tenant, (ctx) => orderPayments(ctx, orderId));
const order = (tenant: string, orderId: string) =>
  h.inTenant(tenant, (ctx) => getOrder(ctx, orderId));
const access = async (tenant: string, orderId: string) =>
  (await h.inTenant(tenant, (ctx) => purchasedItems(ctx, orderId))).map((item) => item.paidAt);
const refundedEvents = () => h.bus.emitted.filter(({ name }) => name === orderRefunded.name);

describe('refunds (ADR 0037)', () => {
  it('refunds part of an order with a reason; the order follows when Stripe confirms', async () => {
    const tenant = await h.sellingPlatform();
    const { orderId, paid } = await h.paidOrder(tenant);

    await refund(tenant, orderId, {
      amount: 10_000,
      reason: 'requested_by_customer',
      requestedBy: 'user-anna',
    });
    expect(h.stripe.refundRequests).toEqual([
      {
        paymentIntentId: paid.paymentIntentId,
        amount: 10_000,
        reason: 'requested_by_customer',
        idempotencyKey: expect.any(String),
      },
    ]);
    // Reserved until Stripe confirms: what is left to refund already counts it.
    expect(await payments(tenant, orderId)).toMatchObject({
      refundable: 39_700,
      refunds: [
        {
          amount: 10_000,
          reason: 'requested_by_customer',
          note: null,
          closeAccess: false,
          source: 'panel',
          requestedBy: 'user-anna',
          confirmedAt: null,
        },
      ],
    });
    expect(await order(tenant, orderId)).toMatchObject({ status: 'paid', refunded: 0 });

    await h.deliver(tenant, 'charge.refunded', h.chargeOf(paid.paymentIntentId));
    expect(await order(tenant, orderId)).toMatchObject({
      status: 'partially-refunded',
      refunded: 10_000,
      accessClosed: false,
    });
    expect((await payments(tenant, orderId))?.refunds).toMatchObject([
      { amount: 10_000, source: 'panel', confirmedAt: expect.any(Date) },
    ]);
    expect(refundedEvents()).toHaveLength(1);
    // A partial refund leaves access open unless asked.
    expect(await access(tenant, orderId)).toEqual([expect.any(Date)]);

    // The rest: refunded whole, access closes.
    await refund(tenant, orderId, { amount: 39_700, reason: 'duplicate' });
    await h.deliver(tenant, 'charge.refunded', h.chargeOf(paid.paymentIntentId));
    expect(await order(tenant, orderId)).toMatchObject({ status: 'refunded', refunded: 49_700 });
    expect(await access(tenant, orderId)).toEqual([null]);
    expect((await payments(tenant, orderId))?.refundable).toBe(0);
    await expect(refund(tenant, orderId, { amount: 1 })).rejects.toMatchObject({
      code: 'not-refundable',
    });
  });

  it('refunds what is left when no amount is given', async () => {
    const tenant = await h.sellingPlatform();
    const { orderId, paid } = await h.paidOrder(tenant);
    await refund(tenant, orderId, { amount: 9_700 });
    await refund(tenant, orderId, {});
    expect(h.stripe.refundRequests.map(({ amount }) => amount)).toEqual([9_700, 40_000]);
    await h.deliver(tenant, 'charge.refunded', h.chargeOf(paid.paymentIntentId));
    expect(await order(tenant, orderId)).toMatchObject({ status: 'refunded', refunded: 49_700 });
    expect((await payments(tenant, orderId))?.refunds.map((item) => item.confirmedAt)).toEqual([
      expect.any(Date),
      expect.any(Date),
    ]);
  });

  it('refuses an amount above what is left, counting refunds Stripe has not confirmed yet', async () => {
    const tenant = await h.sellingPlatform();
    const { orderId } = await h.paidOrder(tenant);
    await refund(tenant, orderId, { amount: 40_000 });
    await expect(refund(tenant, orderId, { amount: 9_701 })).rejects.toMatchObject({
      code: 'refund-too-large',
    });
    await refund(tenant, orderId, { amount: 9_700 });
    expect(h.stripe.refundRequests.map(({ amount }) => amount)).toEqual([40_000, 9_700]);
  });

  it('checks the amount, the reason and its description', async () => {
    const tenant = await h.sellingPlatform();
    const { orderId } = await h.paidOrder(tenant);
    const invalid = (input: RefundInput) =>
      expect(refund(tenant, orderId, input)).rejects.toMatchObject({ code: 'invalid-refund' });
    await invalid({ amount: 0 });
    await invalid({ amount: 10.5 });
    // "Inny" needs a description of 5–300 characters.
    await invalid({ amount: 100, reason: 'other' });
    await invalid({ amount: 100, reason: 'other', note: '  abcd  ' });
    await invalid({ amount: 100, reason: 'other', note: 'x'.repeat(301) });
    // @ts-expect-error an unknown reason, as a forged form would send it
    await invalid({ amount: 100, reason: 'whatever' });
    expect(h.stripe.refundRequests).toEqual([]);

    await refund(tenant, orderId, { amount: 100, reason: 'other', note: ' Błąd w cenie ' });
    expect(h.stripe.refundRequests).toMatchObject([{ amount: 100, reason: null }]);
    expect((await payments(tenant, orderId))?.refunds).toMatchObject([
      { reason: 'other', note: 'Błąd w cenie' },
    ]);
  });

  it('lets only one of two refunds at once take what is left', async () => {
    const tenant = await h.sellingPlatform();
    const { orderId } = await h.paidOrder(tenant);
    const results = await Promise.allSettled([
      refund(tenant, orderId, { amount: 30_000 }),
      refund(tenant, orderId, { amount: 30_000 }),
    ]);
    expect(results.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(h.stripe.refundRequests).toHaveLength(1);
  });

  it('keeps nothing when Stripe does not answer, so the refund can be tried again', async () => {
    const tenant = await h.sellingPlatform();
    const { orderId } = await h.paidOrder(tenant);
    const original = h.stripe.refund;
    h.stripe.refund = () => Promise.reject(new StripeUnreachable());
    await expect(
      refund(tenant, orderId, { amount: 10_000, closeAccess: true }),
    ).rejects.toMatchObject({ code: 'stripe-unreachable' });
    h.stripe.refund = original;
    expect(await payments(tenant, orderId)).toMatchObject({ refundable: 49_700, refunds: [] });
    expect(await order(tenant, orderId)).toMatchObject({ accessClosed: false });
  });

  it('closes access on a partial refund when asked', async () => {
    const tenant = await h.sellingPlatform();
    const course = saleItem();
    const { orderId, paid } = await h.paidOrder(tenant, { items: [course] });
    await refund(tenant, orderId, { amount: 10_000, closeAccess: true });
    await h.deliver(tenant, 'charge.refunded', h.chargeOf(paid.paymentIntentId));

    expect(await order(tenant, orderId)).toMatchObject({
      status: 'partially-refunded',
      accessClosed: true,
    });
    expect(await access(tenant, orderId)).toEqual([null]);
    expect(
      await h.inTenant(tenant, (ctx) =>
        paidAtFor(ctx, BUYER.userId, [{ kind: 'course', refId: course.refId }]),
      ),
    ).toBeNull();
    expect(refundedEvents()).toEqual([{ name: orderRefunded.name, payload: { orderId } }]);
  });

  it('keeps a refund made in Stripe’s dashboard as the part no panel refund accounts for', async () => {
    const tenant = await h.sellingPlatform();
    const { orderId, paid } = await h.paidOrder(tenant);
    const pi = paid.paymentIntentId ?? '';

    await refund(tenant, orderId, { amount: 10_000, requestedBy: 'user-anna' });
    // Meanwhile 5000 more in the dashboard; Stripe tells once about both.
    h.stripe.refundCharge(pi, 15_000);
    await h.deliver(tenant, 'charge.refunded', h.chargeOf(pi));
    expect((await payments(tenant, orderId))?.refunds).toMatchObject([
      { amount: 10_000, source: 'panel', confirmedAt: expect.any(Date) },
      {
        amount: 5_000,
        source: 'stripe',
        reason: null,
        requestedBy: null,
        closeAccess: false,
        confirmedAt: expect.any(Date),
      },
    ]);
    expect(await order(tenant, orderId)).toMatchObject({ refunded: 15_000 });

    // Stripe tells again: nothing new.
    await h.deliver(tenant, 'charge.refunded', h.chargeOf(pi));
    expect((await payments(tenant, orderId))?.refunds).toHaveLength(2);
    expect((await payments(tenant, orderId))?.refundable).toBe(34_700);
  });

  it('asks Stripe again with the same keys when a refund over several payments failed halfway', async () => {
    const tenant = await h.sellingPlatform();
    const items = [saleItem({ installments: 3 })];
    const { orderId, paid } = await h.paidOrder(tenant, { items, installments: 3 });
    const second = h.stripe.payInvoice(paid.subscriptionId ?? '', 16_566);
    await h.deliver(tenant, 'invoice.paid', second.id);
    // Stripe refunds the newest payment, then does not answer for the older one: the panel's refund rolls back.
    const original = h.stripe.refund;
    h.stripe.refund = async (scope, request) => {
      if (request.paymentIntentId === paid.paymentIntentId) throw new StripeUnreachable();
      return original(scope, request);
    };
    await expect(refund(tenant, orderId, { amount: 20_000 })).rejects.toMatchObject({
      code: 'stripe-unreachable',
    });
    h.stripe.refund = original;
    const firstTry = [...h.stripe.refundRequests];

    // Tried again before Stripe's event arrives: the same keys, so Stripe answers with what it already refunded.
    await refund(tenant, orderId, { amount: 20_000 });
    expect(firstTry).toMatchObject([{ paymentIntentId: second.paymentIntentId, amount: 16_566 }]);
    const secondTry = h.stripe.refundRequests.slice(firstTry.length);
    expect(secondTry).toMatchObject([
      { paymentIntentId: second.paymentIntentId, amount: 16_566 },
      { paymentIntentId: paid.paymentIntentId, amount: 3_434 },
    ]);
    expect(secondTry[0]?.idempotencyKey).toBe(firstTry[0]?.idempotencyKey);
    // Stripe refunded the newest payment once.
    expect(h.stripe.refunds.filter((id) => id === second.paymentIntentId)).toHaveLength(1);

    // A further refund is a new one, with a new key.
    await refund(tenant, orderId, { amount: 1_000 });
    const keys = new Set(h.stripe.refundRequests.map((request) => request.idempotencyKey));
    expect(keys.size).toBe(3);
  });

  it('refunds installments newest first; only a refund of everything stops the plan', async () => {
    const tenant = await h.sellingPlatform();
    const items = [saleItem({ installments: 3 })];
    const { orderId, paid } = await h.paidOrder(tenant, { items, installments: 3 });
    const subscriptionId = paid.subscriptionId ?? '';
    const second = h.stripe.payInvoice(subscriptionId, 16_566);
    await h.deliver(tenant, 'invoice.paid', second.id);

    await refund(tenant, orderId, { amount: 20_000 });
    expect(h.stripe.refundRequests).toMatchObject([
      { paymentIntentId: second.paymentIntentId, amount: 16_566 },
      { paymentIntentId: paid.paymentIntentId, amount: 3_434 },
    ]);
    expect(h.stripe.subscriptions.get(subscriptionId)?.status).toBe('active');

    await refund(tenant, orderId, {});
    expect(h.stripe.refundRequests.at(-1)).toMatchObject({
      paymentIntentId: paid.paymentIntentId,
      amount: 13_134,
    });
    expect(h.stripe.subscriptions.get(subscriptionId)?.status).toBe('canceled');
  });

  it('stops the plan when Stripe confirms everything paid refunded, though stopping it failed after the refund', async () => {
    const tenant = await h.sellingPlatform();
    const items = [saleItem({ installments: 3 })];
    const { orderId, paid } = await h.paidOrder(tenant, { items, installments: 3 });
    const subscriptionId = paid.subscriptionId ?? '';
    // Stripe refunds, then does not answer when the plan is stopped.
    const cancel = h.stripe.cancelSubscription;
    h.stripe.cancelSubscription = () => Promise.reject(new StripeUnreachable());
    await expect(refund(tenant, orderId, {})).rejects.toMatchObject({
      code: 'stripe-unreachable',
    });
    h.stripe.cancelSubscription = cancel;
    expect(h.stripe.subscriptions.get(subscriptionId)?.status).toBe('active');

    await h.deliver(tenant, 'charge.refunded', h.chargeOf(paid.paymentIntentId));
    expect(h.stripe.subscriptions.get(subscriptionId)?.status).toBe('canceled');
    await h.deliver(tenant, 'customer.subscription.deleted', subscriptionId);
    expect(await order(tenant, orderId)).toMatchObject({ status: 'refunded' });

    // Stripe tells again: the plan is stopped already, nothing more is asked.
    h.stripe.cancelSubscription = () => Promise.reject(new Error('asked again'));
    await h.deliver(tenant, 'charge.refunded', h.chargeOf(paid.paymentIntentId));
    h.stripe.cancelSubscription = cancel;
  });

  it('stops the plan when everything paid is refunded in Stripe’s dashboard, not when a part is', async () => {
    const tenant = await h.sellingPlatform();
    const items = [saleItem({ installments: 3 })];
    const { orderId, paid } = await h.paidOrder(tenant, { items, installments: 3 });
    const subscriptionId = paid.subscriptionId ?? '';
    const pi = paid.paymentIntentId ?? '';

    h.stripe.refundCharge(pi, 1_000);
    await h.deliver(tenant, 'charge.refunded', h.chargeOf(pi));
    expect(h.stripe.subscriptions.get(subscriptionId)?.status).toBe('active');

    h.stripe.refundCharge(pi);
    await h.deliver(tenant, 'charge.refunded', h.chargeOf(pi));
    expect(h.stripe.subscriptions.get(subscriptionId)?.status).toBe('canceled');
    expect(await order(tenant, orderId)).toMatchObject({ status: 'partially-refunded' });
  });

  it('refuses orders with nothing to refund, and other platforms’ orders', async () => {
    const tenant = await h.sellingPlatform();
    const pending = await h.checkout(tenant);
    await expect(refund(tenant, pending.orderId, { amount: 100 })).rejects.toMatchObject({
      code: 'not-refundable',
    });
    const { orderId } = await h.paidOrder(tenant);
    await expect(refund(randomUUID(), orderId, { amount: 100 })).rejects.toMatchObject({
      code: 'not-found',
    });
    expect(await payments(randomUUID(), orderId)).toBeNull();
  });

  it('gives the refunds Stripe confirmed that the buyer was not told of yet', async () => {
    const tenant = await h.sellingPlatform();
    const { orderId, paid } = await h.paidOrder(tenant);
    const toNotify = () => h.inTenant(tenant, (ctx) => refundsToNotify(ctx, orderId));
    await refund(tenant, orderId, { amount: 10_000 });
    expect(await toNotify()).toEqual([]);

    await h.deliver(tenant, 'charge.refunded', h.chargeOf(paid.paymentIntentId));
    const [first] = await toNotify();
    expect(first).toMatchObject({ amount: 10_000, notifiedAt: null });
    await h.inTenant(tenant, (ctx) => markRefundNotified(ctx, first?.id ?? ''));
    expect(await toNotify()).toEqual([]);
    expect((await payments(tenant, orderId))?.refunds).toMatchObject([
      { notifiedAt: expect.any(Date) },
    ]);
    // Not an id, or another platform's order: nothing.
    await h.inTenant(tenant, (ctx) => markRefundNotified(ctx, 'x'));
    expect(await h.inTenant(randomUUID(), (ctx) => refundsToNotify(ctx, orderId))).toEqual([]);
  });

  describe('that fail or take their time (ADR 0045)', () => {
    it('waits while Stripe sends the money, then counts it', async () => {
      const tenant = await h.sellingPlatform();
      const { orderId, paid } = await h.paidOrder(tenant, { method: 'blik' });
      await refund(tenant, orderId, {});
      const id = h.stripe.setRefund(0, 'pending');
      await h.deliver(tenant, 'charge.refunded', h.chargeOf(paid.paymentIntentId));
      expect(await order(tenant, orderId)).toMatchObject({ status: 'paid', refunded: 0 });
      expect(await payments(tenant, orderId)).toMatchObject({
        refundable: 0,
        refunds: [{ confirmedAt: null, failedAt: null }],
      });
      expect(refundedEvents()).toEqual([]);

      h.stripe.setRefund(0, 'succeeded');
      await h.deliver(tenant, 'refund.updated', id);
      expect(await order(tenant, orderId)).toMatchObject({ status: 'refunded', refunded: 49_700 });
      expect(refundedEvents()).toHaveLength(1);
      expect(await access(tenant, orderId)).toEqual([null]);
    });

    it('gives the money back to the order when a refund fails, so it can be asked again', async () => {
      const tenant = await h.sellingPlatform();
      const { orderId } = await h.paidOrder(tenant, { method: 'p24' });
      await refund(tenant, orderId, { amount: 10_000, closeAccess: true });
      expect(await order(tenant, orderId)).toMatchObject({ accessClosed: true });
      await h.deliver(tenant, 'refund.failed', h.stripe.setRefund(0, 'failed'));

      expect(await order(tenant, orderId)).toMatchObject({
        status: 'paid',
        refunded: 0,
        accessClosed: false,
      });
      expect(await access(tenant, orderId)).toEqual([expect.any(Date)]);
      expect(await payments(tenant, orderId)).toMatchObject({
        refundable: 49_700,
        refunds: [
          { amount: 10_000, failed: 10_000, confirmedAt: null, failedAt: expect.any(Date) },
        ],
      });
      // Nothing came back to the buyer: nothing to tell.
      expect(refundedEvents()).toEqual([]);
      expect(await h.inTenant(tenant, (ctx) => refundsToNotify(ctx, orderId))).toEqual([]);

      // The same refund again is a new one for Stripe, not the answer about the failed one.
      await refund(tenant, orderId, { amount: 10_000, closeAccess: true });
      const [first, second] = h.stripe.refundRequests;
      expect(second?.idempotencyKey).not.toBe(first?.idempotencyKey);
      expect(h.stripe.refundsMade.size).toBe(2);
    });

    it('opens the order again when a refund fails after it succeeded', async () => {
      const tenant = await h.sellingPlatform();
      const { orderId, paid } = await h.paidOrder(tenant);
      await refund(tenant, orderId, {});
      await h.deliver(tenant, 'charge.refunded', h.chargeOf(paid.paymentIntentId));
      expect(await order(tenant, orderId)).toMatchObject({ status: 'refunded' });

      await h.deliver(tenant, 'refund.failed', h.stripe.setRefund(0, 'failed'));
      expect(await order(tenant, orderId)).toMatchObject({ status: 'paid', refunded: 0 });
      expect(await access(tenant, orderId)).toEqual([expect.any(Date)]);
      expect((await payments(tenant, orderId))?.refundable).toBe(49_700);
      expect(h.bus.emitted.at(-1)).toEqual({ name: accessChanged.name, payload: { orderId } });
    });

    it('confirms the refund Stripe names, not the one that waits the longest', async () => {
      const tenant = await h.sellingPlatform();
      const { orderId } = await h.paidOrder(tenant);
      await refund(tenant, orderId, { amount: 5_000, reason: 'duplicate' });
      await refund(tenant, orderId, { amount: 5_000, reason: 'fraudulent' });
      h.stripe.setRefund(0, 'pending');
      await h.deliver(tenant, 'refund.updated', h.stripe.setRefund(1, 'succeeded'));
      expect((await payments(tenant, orderId))?.refunds).toMatchObject([
        { reason: 'duplicate', confirmedAt: null },
        { reason: 'fraudulent', confirmedAt: expect.any(Date) },
      ]);
    });

    it('keeps what succeeded of a refund over several payments, and frees the rest', async () => {
      const tenant = await h.sellingPlatform();
      const items = [saleItem({ installments: 3 })];
      const { orderId, paid } = await h.paidOrder(tenant, { items, installments: 3 });
      const second = h.stripe.payInvoice(paid.subscriptionId ?? '', 16_566);
      await h.deliver(tenant, 'invoice.paid', second.id);
      await refund(tenant, orderId, { amount: 20_000 });
      await h.deliver(tenant, 'charge.refunded', h.chargeOf(second.paymentIntentId));
      await h.deliver(tenant, 'refund.failed', h.stripe.setRefund(1, 'failed'));
      expect(await order(tenant, orderId)).toMatchObject({ refunded: 16_566 });
      expect(await payments(tenant, orderId)).toMatchObject({
        refundable: 16_568,
        refunds: [
          {
            amount: 20_000,
            confirmed: 16_566,
            failed: 3_434,
            confirmedAt: expect.any(Date),
            failedAt: expect.any(Date),
          },
        ],
      });
    });

    it('opens access and tells the buyer right when a refund over several payments fails part by part', async () => {
      const tenant = await h.sellingPlatform();
      const items = [saleItem({ installments: 3 })];
      const { orderId, paid } = await h.paidOrder(tenant, { items, installments: 3 });
      const second = h.stripe.payInvoice(paid.subscriptionId ?? '', 16_566);
      await h.deliver(tenant, 'invoice.paid', second.id);
      const toNotify = () => h.inTenant(tenant, (ctx) => refundsToNotify(ctx, orderId));

      await refund(tenant, orderId, { amount: 20_000, closeAccess: true });
      await h.deliver(tenant, 'charge.refunded', h.chargeOf(second.paymentIntentId));
      expect(refundedEvents()).toHaveLength(1);
      expect(await toNotify()).toEqual([]);
      // The part that succeeded is told once the other failed.
      await h.deliver(tenant, 'refund.failed', h.stripe.setRefund(1, 'failed'));
      expect(refundedEvents()).toHaveLength(2);
      expect(await toNotify()).toMatchObject([{ confirmed: 16_566, failed: 3_434 }]);
      expect(await access(tenant, orderId)).toEqual([null]);
      // Then that part fails too: nothing came back.
      await h.deliver(tenant, 'refund.failed', h.stripe.setRefund(0, 'failed'));
      expect(await order(tenant, orderId)).toMatchObject({ refunded: 0, accessClosed: false });
      expect(await access(tenant, orderId)).toEqual([expect.any(Date)]);
    });

    it('keeps a plan refunded whole as refunded, and gives access back if that refund fails', async () => {
      const tenant = await h.sellingPlatform();
      const items = [saleItem({ installments: 3 })];
      const { orderId, paid } = await h.paidOrder(tenant, { items, installments: 3 });
      await refund(tenant, orderId, { closeAccess: true, requestedBy: 'user-anna' });
      await h.deliver(tenant, 'charge.refunded', h.chargeOf(paid.paymentIntentId));
      await h.deliver(tenant, 'customer.subscription.deleted', paid.subscriptionId ?? '');
      expect(await order(tenant, orderId)).toMatchObject({ status: 'refunded' });
      const announced = refundedEvents().length;
      // Stripe tells of the same refund again (its bank reference came).
      await h.deliver(tenant, 'refund.updated', h.stripe.setRefund(0, 'succeeded'));
      expect(await order(tenant, orderId)).toMatchObject({ status: 'refunded' });
      expect(refundedEvents()).toHaveLength(announced);

      await h.deliver(tenant, 'refund.failed', h.stripe.setRefund(0, 'failed'));
      expect(await order(tenant, orderId)).toMatchObject({ status: 'canceled', refunded: 0 });
      expect(await access(tenant, orderId)).toEqual([expect.any(Date)]);
    });

    it('opens the access a cancelled plan had kept when the refund that closed it fails', async () => {
      const tenant = await h.sellingPlatform();
      const items = [saleItem({ installments: 3 })];
      const { orderId } = await h.paidOrder(tenant, { items, installments: 3 });
      const cancel = (id: string, closeAccess: boolean) =>
        h.inTenant(tenant, (ctx) =>
          cancelPlan(ctx, h.deps, h.bus, id, { closeAccess, canceledBy: 'user-anna' }),
        );
      await cancel(orderId, false);
      await refund(tenant, orderId, { closeAccess: true });
      expect(await access(tenant, orderId)).toEqual([null]);
      await h.deliver(tenant, 'refund.failed', h.stripe.setRefund(0, 'failed'));
      expect(await access(tenant, orderId)).toEqual([expect.any(Date)]);

      // Closed by cancelling the plan: a failed refund changes nothing.
      const other = await h.paidOrder(tenant, {
        items: [saleItem({ installments: 3 })],
        installments: 3,
      });
      await refund(tenant, other.orderId, { amount: 100, closeAccess: true });
      await cancel(other.orderId, true);
      await h.deliver(tenant, 'refund.failed', h.stripe.setRefund(1, 'failed'));
      expect(await access(tenant, other.orderId)).toEqual([null]);
    });

    it('gives Stripe’s ids to refunds kept before it had them', async () => {
      const tenant = await h.sellingPlatform();
      const items = [saleItem({ installments: 3 })];
      const { orderId, paid } = await h.paidOrder(tenant, { items, installments: 3 });
      const second = h.stripe.payInvoice(paid.subscriptionId ?? '', 16_566);
      await h.deliver(tenant, 'invoice.paid', second.id);
      await refund(tenant, orderId, { amount: 16_566, requestedBy: 'user-anna' });
      await h.inTenant(tenant, ({ em }) =>
        em.nativeUpdate(PaymentRefund, { order: orderId }, { parts: [] }),
      );
      // It still holds the newest payment: the next refund takes the older one.
      await refund(tenant, orderId, { amount: 100 });
      expect(h.stripe.refundRequests.at(-1)).toMatchObject({
        paymentIntentId: paid.paymentIntentId,
      });
      await h.deliver(tenant, 'charge.refunded', h.chargeOf(second.paymentIntentId));
      await h.deliver(tenant, 'charge.refunded', h.chargeOf(paid.paymentIntentId));
      expect((await payments(tenant, orderId))?.refunds).toMatchObject([
        { amount: 16_566, source: 'panel', confirmedAt: expect.any(Date) },
        { amount: 100, source: 'panel', confirmedAt: expect.any(Date) },
      ]);
    });

    it('ignores a refund of a payment that is no order’s', async () => {
      const tenant = await h.sellingPlatform();
      h.stripe.refundsMade.set('re_other', {
        id: 're_other',
        paymentIntentId: 'pi_other',
        amount: 100,
        status: 'failed',
      });
      await h.deliver(tenant, 'refund.failed', 're_other');
      expect(refundedEvents()).toEqual([]);
    });
  });

  it('keeps each platform’s refunds to itself', async () => {
    const owner = randomUUID();
    const orderRow = await h.inTenant(owner, async ({ em }) => {
      const row = em.create(PaymentOrder, {
        tenantId: owner,
        number: 1,
        status: 'paid',
        currency: 'PLN',
        total: 100,
        refunded: 0,
        installments: 1,
        paidInstallments: 1,
        buyerUserId: 'u',
        buyerEmail: 'a@b.c',
        buyerName: 'A',
        checkoutSessionId: null,
        subscriptionId: null,
        paidAt: new Date(),
      });
      await em.flush();
      return row.id;
    });
    await expectTenantIsolation({
      orm: h.db.orm,
      entity: PaymentRefund,
      owner,
      makeData: () => ({
        order: orderRow,
        amount: 100,
        confirmed: 0,
        failed: 0,
        parts: [],
        reason: 'duplicate',
        note: null,
        closeAccess: false,
        closedAccess: false,
        source: 'panel',
        requestedBy: null,
        confirmedAt: null,
        failedAt: null,
        notifiedAt: null,
      }),
    });
  });
});

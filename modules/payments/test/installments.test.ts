import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  PaymentOrder,
  accessChanged,
  cancelPlan,
  getOrder,
  hasRunningPlan,
  installmentDue,
  installmentOverdue,
  itemPayments,
  listPlans,
  orderCanceled,
  overdueBuyerIds,
  overdueNotice,
  overduePayUrl,
  paidAtFor,
  planSummary,
  purchasedItems,
  refundOrder,
  StripeUnreachable,
} from '../src/index';
import { BUYER, paymentsHarness, saleItem } from './harness';

// Installment plans in the panel and overdue installments (ADR 0039).

const h = paymentsHarness();
const DAY_MS = 24 * 60 * 60 * 1000;
const FIRST = 16_568;
const REST = 16_566;
const daysFromNow = (days: number) => new Date(Date.now() + days * DAY_MS);
const plan = () => saleItem({ installments: 3 });

/** A 3-installment order with its first installment paid. */
async function startedPlan(tenant: string, item = plan(), buyer = BUYER) {
  const order = await h.paidOrder(tenant, { items: [item], installments: 3, buyer });
  return { ...order, item, subscriptionId: order.paid.subscriptionId ?? '' };
}

async function failInstallment(tenant: string, subscriptionId: string) {
  const invoice = h.stripe.failInvoice(subscriptionId, REST);
  await h.deliver(tenant, 'invoice.payment_failed', invoice.id);
  return invoice;
}

const accessAt = (tenant: string, item: { kind: string; refId: string }, at: Date) =>
  h.inTenant(tenant, (ctx) => paidAtFor(ctx, BUYER.userId, [item], at));

/** Moves the start of the overdue period, as if the installment failed that long ago. */
const overdueSince = (tenant: string, orderId: string, since: Date) =>
  h.inTenant(tenant, async ({ em }) => {
    (await em.findOneOrFail(PaymentOrder, { id: orderId })).overdueSince = since;
    await em.flush();
  });

const eventsNamed = (name: string) => h.bus.emitted.filter((event) => event.name === name);

describe('overdue installments (ADR 0039)', () => {
  it('keeps access for 14 days after the first failure, then suspends it', async () => {
    const tenant = await h.sellingPlatform();
    const { orderId, item, subscriptionId } = await startedPlan(tenant);
    await failInstallment(tenant, subscriptionId);

    const order = await h.inTenant(tenant, (ctx) => getOrder(ctx, orderId));
    expect(order).toMatchObject({ status: 'paid', paidInstallments: 1 });
    expect(order?.overdueSince).toBeInstanceOf(Date);
    expect(await accessAt(tenant, item, daysFromNow(13))).toBeInstanceOf(Date);
    expect(await accessAt(tenant, item, daysFromNow(14.01))).toBeNull();
    expect(await h.inTenant(tenant, (ctx) => overdueBuyerIds(ctx))).toEqual([BUYER.userId]);

    // Told now and 3 days before the end; the access is read again at the end.
    const told = eventsNamed(installmentOverdue.name);
    expect(told.map(({ payload }) => payload)).toEqual([{ orderId }, { orderId }]);
    expect(told[0]?.startAfter).toBeUndefined();
    expect(told[1]?.startAfter?.getTime()).toBeCloseTo(daysFromNow(11).getTime(), -5);
    const [deadline] = eventsNamed(accessChanged.name);
    expect(deadline?.payload).toEqual({ orderId });
    expect(deadline?.startAfter?.getTime()).toBeGreaterThan(daysFromNow(13.99).getTime());
    // The card that pays the overdue installment serves the next ones.
    expect(h.stripe.subscriptions.get(subscriptionId)?.keepsPayingCard).toBe(true);
  });

  it('counts from the first failure, whatever Stripe tries again', async () => {
    const tenant = await h.sellingPlatform();
    const { orderId, subscriptionId } = await startedPlan(tenant);
    const invoice = await failInstallment(tenant, subscriptionId);
    const since = daysFromNow(-5);
    await overdueSince(tenant, orderId, since);
    const before = eventsNamed(installmentOverdue.name).length;
    await h.deliver(tenant, 'invoice.payment_failed', invoice.id);
    expect((await h.inTenant(tenant, (ctx) => getOrder(ctx, orderId)))?.overdueSince).toEqual(
      since,
    );
    expect(eventsNamed(installmentOverdue.name)).toHaveLength(before);
  });

  it('opens access again when the installment is paid', async () => {
    const tenant = await h.sellingPlatform();
    const { orderId, item, subscriptionId } = await startedPlan(tenant);
    const invoice = await failInstallment(tenant, subscriptionId);
    await overdueSince(tenant, orderId, daysFromNow(-20));
    const closed = await h.inTenant(tenant, (ctx) => purchasedItems(ctx, orderId));
    expect(closed[0]?.paidAt).toBeNull();
    const [payment] = await h.inTenant(tenant, (ctx) => itemPayments(ctx, item));
    expect(payment?.givesAccess).toBe(false);

    h.stripe.payOpenInvoice(invoice.id);
    await h.deliver(tenant, 'invoice.paid', invoice.id);
    expect(await h.inTenant(tenant, (ctx) => getOrder(ctx, orderId))).toMatchObject({
      paidInstallments: 2,
      overdueSince: null,
    });
    expect(await accessAt(tenant, item, new Date())).toBeInstanceOf(Date);
    expect(eventsNamed(accessChanged.name).at(-1)).toEqual({
      name: accessChanged.name,
      payload: { orderId },
    });
    // The failure's event, delivered late, changes nothing: the invoice is paid.
    await h.deliver(tenant, 'invoice.payment_failed', invoice.id);
    expect((await h.inTenant(tenant, (ctx) => getOrder(ctx, orderId)))?.overdueSince).toBeNull();
  });

  it('stays overdue from the next installment when that one is due too', async () => {
    const tenant = await h.sellingPlatform();
    const { orderId, subscriptionId } = await startedPlan(tenant);
    const paidAt = daysFromNow(-70);
    await h.inTenant(tenant, async ({ em }) => {
      (await em.findOneOrFail(PaymentOrder, { id: orderId })).paidAt = paidAt;
      await em.flush();
    });
    const invoice = await failInstallment(tenant, subscriptionId);
    await failInstallment(tenant, subscriptionId);
    h.stripe.payOpenInvoice(invoice.id);
    await h.deliver(tenant, 'invoice.paid', invoice.id);
    const order = await h.inTenant(tenant, (ctx) => getOrder(ctx, orderId));
    expect(order?.paidInstallments).toBe(2);
    expect(order?.overdueSince).toEqual(installmentDue(paidAt, 2));
  });

  it('ignores a first payment that failed at checkout, and invoices of no order', async () => {
    const tenant = await h.sellingPlatform();
    const { subscriptionId } = await startedPlan(tenant);
    const stray = h.stripe.failInvoice('sub_other', REST);
    h.bus.emitted.length = 0;
    await h.deliver(tenant, 'invoice.payment_failed', stray.id);
    expect(eventsNamed(installmentOverdue.name)).toEqual([]);
    expect(h.stripe.subscriptions.get(subscriptionId)?.keepsPayingCard).toBe(false);
  });

  it('tells the student once at the failure and once before access is suspended', async () => {
    const tenant = await h.sellingPlatform();
    const { orderId, subscriptionId } = await startedPlan(tenant);
    const invoice = await failInstallment(tenant, subscriptionId);
    const notice = (at?: Date) =>
      h.inTenant(tenant, (ctx) => overdueNotice(ctx, h.deps, orderId, at));

    const first = await notice();
    expect(first).toMatchObject({ kind: 'overdue', amount: REST, payUrl: invoice.hostedUrl });
    expect(first?.suspendedAt.getTime()).toBeCloseTo(daysFromNow(14).getTime(), -5);
    expect(await notice()).toBeNull();
    expect(await notice(daysFromNow(11.1))).toMatchObject({ kind: 'reminder' });
    expect(await notice(daysFromNow(11.2))).toBeNull();

    h.stripe.payOpenInvoice(invoice.id);
    await h.deliver(tenant, 'invoice.paid', invoice.id);
    expect(await notice(daysFromNow(11.1))).toBeNull();
  });

  it('gives only the buyer the page to pay an unpaid installment (ADR 0041)', async () => {
    const tenant = await h.sellingPlatform();
    const { orderId, subscriptionId } = await startedPlan(tenant);
    const urlFor = (buyerUserId: string) =>
      h.inTenant(tenant, (ctx) => overduePayUrl(ctx, h.deps, { orderId, buyerUserId }));
    const running = (userId: string) => h.inTenant(tenant, (ctx) => hasRunningPlan(ctx, userId));
    expect(await urlFor(BUYER.userId)).toBeNull();
    const invoice = await failInstallment(tenant, subscriptionId);

    expect(await urlFor(BUYER.userId)).toBe(`https://invoice.stripe.test/${invoice.id}`);
    expect(await urlFor(randomUUID())).toBeNull();
    expect(await running(BUYER.userId)).toBe(true);
    // An invoice without Stripe's page is not a paid one.
    const noPage = {
      ...h.deps,
      gateway: {
        ...h.deps.gateway,
        openInvoices: () => Promise.resolve([{ ...invoice, hostedUrl: null }]),
      },
    };
    await expect(
      h.inTenant(tenant, (ctx) =>
        overduePayUrl(ctx, noPage, { orderId, buyerUserId: BUYER.userId }),
      ),
    ).rejects.toMatchObject({ code: 'not-ready' });
    expect(await running(randomUUID())).toBe(false);
    await h.inTenant(tenant, (ctx) =>
      cancelPlan(ctx, h.deps, h.bus, orderId, { closeAccess: false, canceledBy: 'anna' }),
    );
    expect(await running(BUYER.userId)).toBe(false);
  });

  it('says nothing about an installment paid while its event is on the way', async () => {
    const tenant = await h.sellingPlatform();
    const { orderId, subscriptionId } = await startedPlan(tenant);
    const invoice = await failInstallment(tenant, subscriptionId);
    h.stripe.payOpenInvoice(invoice.id);
    expect(await h.inTenant(tenant, (ctx) => overdueNotice(ctx, h.deps, orderId))).toBeNull();
  });

  it('is not overdue when the installment was paid while the job waited for the order', async () => {
    const tenant = await h.sellingPlatform();
    const { orderId, subscriptionId } = await startedPlan(tenant);
    const invoice = h.stripe.failInvoice(subscriptionId, REST);
    const retrieve = h.stripe.retrieveInvoice;
    h.stripe.retrieveInvoice = async (scope, id) => {
      const view = await retrieve(scope, id);
      if (view.open) h.stripe.payOpenInvoice(id);
      return view;
    };
    await h.deliver(tenant, 'invoice.payment_failed', invoice.id);
    expect((await h.inTenant(tenant, (ctx) => getOrder(ctx, orderId)))?.overdueSince).toBeNull();
  });

  it('counts an installment settled outside Stripe once, with nothing to refund', async () => {
    const tenant = await h.sellingPlatform();
    const { orderId, subscriptionId } = await startedPlan(tenant);
    const invoice = await failInstallment(tenant, subscriptionId);
    h.stripe.invoices.set(invoice.id, { ...invoice, open: false, paid: true, amountDue: 0 });
    await h.deliver(tenant, 'invoice.paid', invoice.id);
    await h.deliver(tenant, 'invoice.paid', invoice.id);
    expect(await h.inTenant(tenant, (ctx) => getOrder(ctx, orderId))).toMatchObject({
      paidInstallments: 2,
      overdueSince: null,
    });
    await h.inTenant(tenant, (ctx) => refundOrder(ctx, h.deps, orderId));
    expect(h.stripe.refundRequests.map(({ amount }) => amount)).toEqual([FIRST]);
  });

  it('is no longer overdue when the creator voids the invoice in Stripe', async () => {
    const tenant = await h.sellingPlatform();
    const { orderId, subscriptionId } = await startedPlan(tenant);
    const invoice = await failInstallment(tenant, subscriptionId);
    h.stripe.invoices.set(invoice.id, { ...invoice, open: false });
    await h.deliver(tenant, 'invoice.voided', invoice.id);
    expect(await h.inTenant(tenant, (ctx) => getOrder(ctx, orderId))).toMatchObject({
      paidInstallments: 1,
      overdueSince: null,
    });
  });

  it('is paid again when the last installment of a plan Stripe ended is paid', async () => {
    const tenant = await h.sellingPlatform();
    const { orderId, item, subscriptionId } = await startedPlan(tenant);
    const second = h.stripe.payInvoice(subscriptionId, REST);
    await h.deliver(tenant, 'invoice.paid', second.id);
    const last = await failInstallment(tenant, subscriptionId);
    h.stripe.endSubscription(subscriptionId);
    await h.deliver(tenant, 'customer.subscription.deleted', subscriptionId);
    expect(await h.inTenant(tenant, (ctx) => getOrder(ctx, orderId))).toMatchObject({
      status: 'canceled',
      overdueSince: null,
    });
    expect(await accessAt(tenant, item, new Date())).toBeNull();

    h.stripe.payOpenInvoice(last.id);
    await h.deliver(tenant, 'invoice.paid', last.id);
    expect(await h.inTenant(tenant, (ctx) => getOrder(ctx, orderId))).toMatchObject({
      status: 'paid',
      paidInstallments: 3,
    });
    expect(await accessAt(tenant, item, new Date())).toBeInstanceOf(Date);
  });

  it('takes no more money for a plan Stripe ended with more than one installment left', async () => {
    const tenant = await h.sellingPlatform();
    const { subscriptionId } = await startedPlan(tenant);
    const invoice = await failInstallment(tenant, subscriptionId);
    h.stripe.endSubscription(subscriptionId);
    await h.deliver(tenant, 'customer.subscription.deleted', subscriptionId);
    expect(h.stripe.invoices.get(invoice.id)?.open).toBe(false);
  });
});

describe('cancelling a plan (ADR 0039)', () => {
  const cancel = (tenant: string, orderId: string, closeAccess: boolean) =>
    h.inTenant(tenant, (ctx) =>
      cancelPlan(ctx, h.deps, h.bus, orderId, { closeAccess, canceledBy: 'user-anna' }),
    );

  it.each([true, false])('stops the charges; takes access away: %s', async (closeAccess) => {
    const tenant = await h.sellingPlatform();
    const { orderId, item, subscriptionId } = await startedPlan(tenant);
    const invoice = await failInstallment(tenant, subscriptionId);
    await cancel(tenant, orderId, closeAccess);

    expect(h.stripe.subscriptions.get(subscriptionId)?.status).toBe('canceled');
    expect(h.stripe.invoices.get(invoice.id)?.open).toBe(false);
    expect(h.stripe.refunds).toEqual([]);
    await h.deliver(tenant, 'customer.subscription.deleted', subscriptionId);
    expect(await h.inTenant(tenant, (ctx) => getOrder(ctx, orderId))).toMatchObject({
      status: 'canceled',
      accessClosed: closeAccess,
      canceledBy: 'user-anna',
      overdueSince: null,
    });
    expect(eventsNamed(orderCanceled.name)).toHaveLength(1);
    const access = await accessAt(tenant, item, daysFromNow(60));
    if (closeAccess) expect(access).toBeNull();
    else expect(access).toBeInstanceOf(Date);

    // What was paid can still be refunded, which closes the access kept.
    await h.inTenant(tenant, (ctx) => refundOrder(ctx, h.deps, orderId));
    const [paymentIntentId = ''] = h.stripe.refunds;
    await h.deliver(tenant, 'charge.refunded', h.chargeOf(paymentIntentId));
    expect(await accessAt(tenant, item, new Date())).toBeNull();
  });

  it('leaves everything as it was when Stripe does not stop the plan', async () => {
    const tenant = await h.sellingPlatform();
    const { orderId, subscriptionId } = await startedPlan(tenant);
    const invoice = await failInstallment(tenant, subscriptionId);
    h.stripe.cancelSubscription = () => Promise.reject(new StripeUnreachable());
    await expect(cancel(tenant, orderId, true)).rejects.toMatchObject({
      code: 'stripe-unreachable',
    });
    expect(h.stripe.invoices.get(invoice.id)?.open).toBe(true);
    expect((await h.inTenant(tenant, (ctx) => getOrder(ctx, orderId)))?.status).toBe('paid');
  });

  it('cancels the plan even when its unpaid invoice cannot be voided', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const tenant = await h.sellingPlatform();
    const { orderId, subscriptionId } = await startedPlan(tenant);
    await failInstallment(tenant, subscriptionId);
    h.stripe.voidInvoice = () => Promise.reject(new StripeUnreachable());
    await cancel(tenant, orderId, false);
    expect(await h.inTenant(tenant, (ctx) => getOrder(ctx, orderId))).toMatchObject({
      status: 'canceled',
      canceledBy: 'user-anna',
    });
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
  });

  it('refuses orders with no running plan, and other platforms’ orders', async () => {
    const tenant = await h.sellingPlatform();
    const other = await h.sellingPlatform();
    const once = await h.paidOrder(tenant);
    await expect(cancel(tenant, once.orderId, true)).rejects.toMatchObject({
      code: 'not-cancelable',
    });
    const { orderId } = await startedPlan(tenant);
    await expect(cancel(other, orderId, true)).rejects.toMatchObject({ code: 'not-found' });
    await cancel(tenant, orderId, true);
    await expect(cancel(tenant, orderId, true)).rejects.toMatchObject({ code: 'not-cancelable' });
  });
});

describe('the list of plans (ADR 0039)', () => {
  it('lists plans by tab with their next date and state, and sums what they bring a month', async () => {
    const tenant = await h.sellingPlatform();
    await h.paidOrder(tenant);
    const person = (name: string) => ({ userId: randomUUID(), email: `${name}@example.com`, name });
    const running = await startedPlan(tenant, plan(), person('ola'));
    const late = await startedPlan(tenant, plan(), person('jan'));
    await failInstallment(tenant, late.subscriptionId);
    const gone = await startedPlan(tenant, plan(), person('ewa'));
    await h.inTenant(tenant, (ctx) =>
      cancelPlan(ctx, h.deps, h.bus, gone.orderId, { closeAccess: true, canceledBy: 'user-anna' }),
    );
    const done = await startedPlan(tenant, plan(), person('iga'));
    for (let index = 0; index < 2; index += 1) {
      const invoice = h.stripe.payInvoice(done.subscriptionId, REST);
      await h.deliver(tenant, 'invoice.paid', invoice.id);
    }

    const list = (query: Parameters<typeof listPlans>[1], now?: Date) =>
      h.inTenant(tenant, (ctx) => listPlans(ctx, query, now));
    const names = async (query: Parameters<typeof listPlans>[1]) =>
      (await list(query)).plans.map(({ order }) => order.buyer.name);
    expect(await names({})).toEqual(['iga', 'ewa', 'jan', 'ola']);
    expect(await names({ tab: 'active' })).toEqual(['ola']);
    expect(await names({ tab: 'overdue' })).toEqual(['jan']);
    expect(await names({ tab: 'canceled' })).toEqual(['ewa']);
    expect(await names({ query: 'JAN@' })).toEqual(['jan']);
    expect(await names({ query: `#${running.number}` })).toEqual(['ola']);
    expect(await list({ pageSize: 1, page: 2 })).toMatchObject({ total: 4, plans: [{}] });

    const [active] = (await list({ tab: 'active' })).plans;
    expect(active).toMatchObject({ state: 'active', monthly: REST, cancelable: true });
    expect(active?.nextAt).toEqual(installmentDue(active?.order.paidAt ?? new Date(), 1));
    expect((await list({ tab: 'overdue' })).plans[0]).toMatchObject({
      state: 'overdue',
      cancelable: true,
    });
    expect((await list({ tab: 'overdue' }, daysFromNow(15))).plans[0]?.state).toBe('suspended');
    const states = (await list({})).plans.map(({ state, nextAt }) => [state, nextAt === null]);
    expect(states.slice(0, 2)).toEqual([
      ['completed', true],
      ['canceled', true],
    ]);
    expect(await h.inTenant(tenant, (ctx) => planSummary(ctx))).toEqual({
      total: 4,
      running: 2,
      overdue: 1,
      monthly: [{ currency: 'PLN', amount: 2 * REST }],
    });
    expect(FIRST + 2 * REST).toBe(49_700);

    const other = await h.sellingPlatform();
    expect(await h.inTenant(other, (ctx) => listPlans(ctx))).toEqual({ plans: [], total: 0 });
    expect(await h.inTenant(other, (ctx) => overdueBuyerIds(ctx))).toEqual([]);
  });

  it('charges on the day the plan started, or the last day of a shorter month', () => {
    const start = new Date('2027-01-31T10:00:00Z');
    expect(installmentDue(start, 1)).toEqual(new Date('2027-02-28T10:00:00Z'));
    expect(installmentDue(start, 2)).toEqual(new Date('2027-03-31T10:00:00Z'));
  });
});

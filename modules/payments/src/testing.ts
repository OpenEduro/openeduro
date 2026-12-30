import { randomUUID } from 'node:crypto';
import {
  StripeRefused,
  type ChargeView,
  type CheckoutRequest,
  type CheckoutView,
  type EventView,
  type InvoiceView,
  type RefundRequest,
  type StripeGateway,
  type StripeScope,
  type SubscriptionView,
} from './gateway';
import type { StripeAccountView } from './rules';

/**
 * An in-memory Stripe for tests (ADR 0030): accounts, checkout sessions, charges, subscriptions, invoices and events,
 * with what the module asked of it. Tests move a payment along as Stripe would (`pay`, `payInvoice`, `refundCharge`,
 * `endSubscription`) and get the event Stripe would send (`event`).
 */
export interface FakeStripe extends StripeGateway {
  accounts: Map<string, StripeAccountView>;
  /** Secret keys of `keys` mode → their account. */
  keys: Map<string, string>;
  checkouts: Map<string, { scope: StripeScope; request: CheckoutRequest; view: CheckoutView }>;
  charges: Map<string, ChargeView & { id: string }>;
  subscriptions: Map<string, SubscriptionView & { limit: number | null; keepsPayingCard: boolean }>;
  invoices: Map<string, InvoiceView>;
  events: Map<string, EventView>;
  /** The payments refunded through the module, in order. */
  refunds: string[];
  /** Every refund the module asked for, in order. */
  refundRequests: RefundRequest[];
  /** An account as Stripe would describe it, ready to take payments unless changed. */
  setAccount(id: string, fields?: Partial<StripeAccountView>): StripeAccountView;
  /** The student paid the checkout (by card unless `method` says otherwise): its payment (or first installment). */
  pay(checkoutId: string, method?: string): CheckoutView;
  /** The checkout was abandoned: Stripe expired its session. */
  expire(checkoutId: string): CheckoutView;
  /** The checkout's delayed payment (e.g. a bank transfer) failed. */
  fail(checkoutId: string): CheckoutView;
  /** Stripe charged the next installment. */
  payInvoice(subscriptionId: string, amount: number): InvoiceView;
  /** Stripe could not charge the next installment: its invoice waits to be paid. */
  failInvoice(subscriptionId: string, amount: number): InvoiceView;
  /** The student paid a waiting invoice (through Stripe's link, or a later attempt). */
  payOpenInvoice(invoiceId: string): InvoiceView;
  /**
   * The creator refunded a charge (from the dashboard or the module): whole, or up to `refunded` (what the charge has
   * refunded in all, as Stripe's `amount_refunded`).
   */
  refundCharge(paymentIntentId: string, refunded?: number): ChargeView & { id: string };
  /** Stripe ended a subscription (its plan, or unpaid installments). */
  endSubscription(subscriptionId: string): void;
  /** An event Stripe would send about an object. */
  event(type: string, objectId: string): EventView;
}

const ready = (id: string): StripeAccountView => ({
  id,
  detailsSubmitted: true,
  chargesEnabled: true,
  payoutsEnabled: true,
  currentlyDue: [],
  pastDue: [],
  pendingVerification: [],
  disabledReason: null,
  capabilities: { card_payments: 'active', blik_payments: 'active', p24_payments: 'active' },
});

const newId = (prefix: string) => `${prefix}_${randomUUID().replaceAll('-', '').slice(0, 16)}`;

const PAID = { paid: true, open: false, amountDue: 0, hostedUrl: null } as const;

export function fakeStripe(): FakeStripe {
  const accounts = new Map<string, StripeAccountView>();
  const keys = new Map<string, string>();
  const checkouts: FakeStripe['checkouts'] = new Map();
  const charges: FakeStripe['charges'] = new Map();
  const subscriptions: FakeStripe['subscriptions'] = new Map();
  const invoices: FakeStripe['invoices'] = new Map();
  const events: FakeStripe['events'] = new Map();
  const refunds: string[] = [];
  const refundRequests: RefundRequest[] = [];

  const accountOf = (scope: StripeScope): StripeAccountView => {
    const id = scope.mode === 'connect' ? scope.account : keys.get(scope.secretKey);
    const account = id ? accounts.get(id) : undefined;
    if (!account) throw new StripeRefused('No such account');
    return account;
  };
  const found = <T>(map: Map<string, T>, id: string): T => {
    const value = map.get(id);
    if (!value) throw new StripeRefused(`No such object: ${id}`);
    return value;
  };
  const charge = (paymentIntentId: string, amount: number) => {
    const created = { id: newId('ch'), paymentIntentId, amount, amountRefunded: 0 };
    charges.set(created.id, created);
    return created;
  };
  const setAccount = (id: string, fields: Partial<StripeAccountView> = {}) => {
    // An account keeps the platform its metadata names.
    const account = { ...ready(id), tenantId: accounts.get(id)?.tenantId ?? null, ...fields };
    accounts.set(id, account);
    return account;
  };
  const refundCharge = (paymentIntentId: string, amount?: number) => {
    const refunded = [...charges.values()].find((item) => item.paymentIntentId === paymentIntentId);
    if (!refunded) throw new StripeRefused('No such payment');
    const updated = {
      ...refunded,
      amountRefunded: Math.min(refunded.amount, amount ?? refunded.amount),
    };
    charges.set(refunded.id, updated);
    return updated;
  };
  const endSubscription = (subscriptionId: string) => {
    const subscription = found(subscriptions, subscriptionId);
    subscriptions.set(subscriptionId, { ...subscription, status: 'canceled' });
  };

  return {
    accounts,
    keys,
    checkouts,
    charges,
    subscriptions,
    invoices,
    events,
    refunds,
    refundRequests,
    setAccount,
    refundCharge,
    endSubscription,
    expire(checkoutId) {
      const checkout = found(checkouts, checkoutId);
      const view: CheckoutView = { ...checkout.view, clientSecret: null, status: 'expired' };
      checkouts.set(checkoutId, { ...checkout, view });
      return view;
    },
    fail(checkoutId) {
      const checkout = found(checkouts, checkoutId);
      const view: CheckoutView = { ...checkout.view, clientSecret: null, status: 'complete' };
      checkouts.set(checkoutId, { ...checkout, view });
      return view;
    },
    pay(checkoutId, method = 'card') {
      const checkout = found(checkouts, checkoutId);
      const { installments, amount } = checkout.request;
      const paid = installments ? installments.first : amount;
      const paymentIntentId = newId('pi');
      const subscriptionId = installments ? newId('sub') : null;
      if (subscriptionId) {
        subscriptions.set(subscriptionId, {
          id: subscriptionId,
          status: 'active',
          limit: null,
          keepsPayingCard: false,
        });
        const invoiceId = newId('in');
        invoices.set(invoiceId, {
          id: invoiceId,
          subscriptionId,
          paymentIntentId,
          amountPaid: paid,
          ...PAID,
        });
      }
      charge(paymentIntentId, paid);
      const view: CheckoutView = {
        ...checkout.view,
        clientSecret: null,
        status: 'complete',
        paid: true,
        paymentIntentId,
        subscriptionId,
        amountPaid: paid,
        paymentMethod: method,
      };
      checkouts.set(checkoutId, { ...checkout, view });
      return view;
    },
    payInvoice(subscriptionId, amount) {
      const paymentIntentId = newId('pi');
      charge(paymentIntentId, amount);
      const invoice = {
        id: newId('in'),
        subscriptionId,
        paymentIntentId,
        amountPaid: amount,
        ...PAID,
      };
      invoices.set(invoice.id, invoice);
      return invoice;
    },
    failInvoice(subscriptionId, amount) {
      const id = newId('in');
      const invoice: InvoiceView = {
        id,
        subscriptionId,
        paymentIntentId: null,
        amountPaid: 0,
        paid: false,
        open: true,
        amountDue: amount,
        hostedUrl: `https://invoice.stripe.test/${id}`,
      };
      invoices.set(id, invoice);
      return invoice;
    },
    payOpenInvoice(invoiceId) {
      const invoice = found(invoices, invoiceId);
      if (!invoice.open) throw new StripeRefused('The invoice is not open');
      const paymentIntentId = newId('pi');
      charge(paymentIntentId, invoice.amountDue);
      const paid = { ...invoice, ...PAID, paymentIntentId, amountPaid: invoice.amountDue };
      invoices.set(invoiceId, paid);
      return paid;
    },
    event(type, objectId) {
      const view = { id: newId('evt'), type, objectId };
      events.set(view.id, view);
      return view;
    },

    async createAccount({ tenantId }) {
      return {
        id: setAccount(newId('acct'), { tenantId, detailsSubmitted: false, chargesEnabled: false })
          .id,
      };
    },

    async accountLink(account, urls) {
      return `https://connect.stripe.test/setup/${account}?return=${encodeURIComponent(urls.return)}`;
    },
    async retrieveAccount(scope) {
      return accountOf(scope);
    },
    async createCheckout(scope, request) {
      accountOf(scope);
      const id = newId('cs');
      const view: CheckoutView = {
        id,
        clientSecret: `${id}_secret`,
        status: 'open',
        paid: false,
        orderId: request.orderId,
        paymentIntentId: null,
        subscriptionId: null,
        amountPaid: 0,
        paymentMethod: null,
      };
      checkouts.set(id, { scope, request, view });
      return view;
    },
    async retrieveCheckout(_scope, id) {
      return found(checkouts, id).view;
    },
    async limitInstallments(_scope, subscriptionId, count) {
      const subscription = found(subscriptions, subscriptionId);
      subscriptions.set(subscriptionId, { ...subscription, limit: count });
    },
    async refund(_scope, request) {
      const { paymentIntentId, amount, idempotencyKey } = request;
      // Stripe answers a repeated key with the first refund, and refunds nothing more.
      if (refundRequests.some((each) => each.idempotencyKey === idempotencyKey)) {
        refundRequests.push(request);
        return;
      }
      const refunded = [...charges.values()].find(
        (item) => item.paymentIntentId === paymentIntentId,
      );
      if (!refunded || refunded.amountRefunded + amount > refunded.amount) {
        throw new StripeRefused('Refund exceeds the charge');
      }
      refundCharge(paymentIntentId, refunded.amountRefunded + amount);
      refunds.push(paymentIntentId);
      refundRequests.push(request);
    },
    async cancelSubscription(_scope, subscriptionId) {
      endSubscription(subscriptionId);
    },
    async retrieveEvent(_scope, id) {
      return found(events, id);
    },
    async retrieveCharge(_scope, id) {
      return found(charges, id);
    },
    async retrieveSubscription(_scope, id) {
      return found(subscriptions, id);
    },
    async retrieveInvoice(_scope, id) {
      return found(invoices, id);
    },
    async openInvoices(_scope, subscriptionId) {
      return [...invoices.values()].filter(
        (invoice) => invoice.open && invoice.subscriptionId === subscriptionId,
      );
    },
    async voidInvoice(_scope, id) {
      invoices.set(id, { ...found(invoices, id), open: false });
    },
    async keepPayingCard(_scope, subscriptionId) {
      const subscription = found(subscriptions, subscriptionId);
      subscriptions.set(subscriptionId, { ...subscription, keepsPayingCard: true });
    },
  };
}

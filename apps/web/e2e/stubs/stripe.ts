// Stripe's API for e2e (ADR 0030): the subset the payments module asks of Stripe (Connect accounts and their onboarding
// links, checkout sessions, subscriptions for installments, invoices, refunds, events and charges), in memory behind a
// small HTTP server that the app reaches through STRIPE_API_URL. Playwright starts it (playwright.config.ts) and waits
// for /health. Stripe.js cannot run offline, so the e2e-only paths under /test/ stand in for the browser's side: the
// onboarding a creator finishes on Stripe, and a student paying a checkout. Like Stripe, the stub sends its events to
// the app's Connect webhook, signed with STRIPE_WEBHOOK_SECRET. No real key ever reaches it.
import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { signStripePayload } from '@openeduro/payments';

const port = Number(process.env.E2E_STRIPE_PORT ?? 3103);
const origin = `http://localhost:${port}`;
const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET ?? 'whsec_e2e';
const METHODS = ['card_payments', 'blik_payments', 'p24_payments'] as const;

interface Account {
  id: string;
  tenantId: string | null;
  complete: boolean;
  /** Where the app runs, from its onboarding link: its webhook gets the account's events. */
  appOrigin: string | null;
}

interface Session {
  id: string;
  account: string | null;
  mode: 'payment' | 'subscription';
  amountTotal: number;
  currency: string;
  customerEmail: string | null;
  metadata: Record<string, string>;
  returnUrl: string;
  clientSecret: string;
  paymentIntent: string | null;
  subscription: string | null;
  /** The payment's method type once paid (`card`, `blik`, …). */
  method: string;
  /** A checkout the student never paid: it ran out of time, or its delayed payment failed. */
  ended: 'expired' | 'failed' | null;
}

interface Charge {
  id: string;
  account: string | null;
  paymentIntent: string;
  amount: number;
  amountRefunded: number;
  appOrigin: string | null;
}

interface Refund {
  id: string;
  account: string | null;
  paymentIntent: string;
  amount: number;
  status: 'succeeded' | 'failed';
}

interface Dispute {
  id: string;
  account: string | null;
  paymentIntent: string;
  amount: number;
  status: string;
  created: number;
}

interface Subscription {
  id: string;
  account: string | null;
  status: 'active' | 'canceled';
  startDate: number;
  latestInvoice: string;
  cancelAt: number | null;
  appOrigin: string | null;
}

interface Invoice {
  id: string;
  account: string | null;
  subscription: string;
  /** Null while it waits to be paid. */
  paymentIntent: string | null;
  status: 'open' | 'paid' | 'void';
  amountPaid: number;
  amountRemaining: number;
}

interface StoredEvent {
  id: string;
  type: string;
  account: string | null;
  objectId: string;
  created: number;
}

const accounts = new Map<string, Account>();
/** Secret keys of a platform's own keys (no Connect) → their account. */
const keyAccounts = new Map<string, string>();
const sessions = new Map<string, Session>();
const charges = new Map<string, Charge>();
const subscriptions = new Map<string, Subscription>();
const invoices = new Map<string, Invoice>();
const events = new Map<string, StoredEvent>();
const refunds = new Map<string, Refund>();
const disputes = new Map<string, Dispute>();
/** Refunds by their idempotency key: Stripe answers a repeated request with the first refund. */
const refundsByKey = new Map<string, Refund>();

const newId = (prefix: string) => `${prefix}_${randomUUID().replaceAll('-', '').slice(0, 16)}`;
const seconds = () => Math.floor(Date.now() / 1000);
/**
 * The app's address for webhooks, from a return address: `localhost` with its port, also for a platform's
 * `<address>.localhost` (Node does not resolve those, and the webhook's route does not depend on the host).
 */
const originOf = (url: string): string | null => {
  if (!URL.canParse(url)) return null;
  const parsed = new URL(url);
  if (parsed.hostname.endsWith('.localhost')) parsed.hostname = 'localhost';
  return parsed.origin;
};

class Refusal extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

// ---- Stripe's objects as its API describes them (only what the payments module reads, and their `object`).

function accountJson(account: Account) {
  return {
    id: account.id,
    object: 'account',
    metadata: account.tenantId ? { tenant_id: account.tenantId } : {},
    details_submitted: account.complete,
    charges_enabled: account.complete,
    payouts_enabled: account.complete,
    requirements: {
      currently_due: account.complete ? [] : ['individual.id_number'],
      past_due: [],
      pending_verification: [],
      disabled_reason: account.complete ? null : 'requirements.past_due',
    },
    capabilities: Object.fromEntries(
      METHODS.map((name) => [name, account.complete ? 'active' : 'inactive']),
    ),
  };
}

/** A checkout session; its payment with the payment's method when asked for `expand[]=payment_intent.payment_method`. */
function sessionJson(session: Session, expand: string[] = []) {
  const paid = session.paymentIntent !== null || session.subscription !== null;
  const status =
    paid || session.ended === 'failed' ? 'complete' : session.ended ? 'expired' : 'open';
  const paymentIntent =
    session.paymentIntent && expand.includes('payment_intent.payment_method')
      ? {
          id: session.paymentIntent,
          object: 'payment_intent',
          payment_method: { id: newId('pm'), object: 'payment_method', type: session.method },
        }
      : session.paymentIntent;
  return {
    id: session.id,
    object: 'checkout.session',
    ui_mode: 'elements',
    mode: session.mode,
    client_secret: session.clientSecret,
    status,
    payment_status: paid ? 'paid' : 'unpaid',
    amount_total: session.amountTotal,
    currency: session.currency,
    customer_email: session.customerEmail,
    metadata: session.metadata,
    return_url: session.returnUrl,
    payment_intent: paymentIntent,
    subscription: session.subscription,
  };
}

const refundJson = (refund: Refund) => ({
  id: refund.id,
  object: 'refund',
  amount: refund.amount,
  payment_intent: refund.paymentIntent,
  status: refund.status,
});

const disputeJson = (dispute: Dispute) => ({
  id: dispute.id,
  object: 'dispute',
  amount: dispute.amount,
  payment_intent: dispute.paymentIntent,
  status: dispute.status,
  created: dispute.created,
});

/** Gives part of a charge back, as Stripe does for a card: at once. */
function makeRefund(charge: Charge, amount: number): Refund {
  charge.amountRefunded += amount;
  const refund: Refund = {
    id: newId('re'),
    account: charge.account,
    paymentIntent: charge.paymentIntent,
    amount,
    status: 'succeeded',
  };
  refunds.set(refund.id, refund);
  return refund;
}

const chargeJson = (charge: Charge) => ({
  id: charge.id,
  object: 'charge',
  payment_intent: charge.paymentIntent,
  amount: charge.amount,
  amount_refunded: charge.amountRefunded,
  refunded: charge.amountRefunded >= charge.amount,
});

const subscriptionJson = (subscription: Subscription) => ({
  id: subscription.id,
  object: 'subscription',
  status: subscription.status,
  start_date: subscription.startDate,
  latest_invoice: subscription.latestInvoice,
  cancel_at: subscription.cancelAt,
});

const invoiceJson = (invoice: Invoice) => ({
  id: invoice.id,
  object: 'invoice',
  status: invoice.status,
  amount_paid: invoice.amountPaid,
  amount_remaining: invoice.amountRemaining,
  hosted_invoice_url: `${origin}/test/invoices/${invoice.id}`,
  parent: {
    type: 'subscription_details',
    subscription_details: { subscription: invoice.subscription },
  },
  payments: {
    object: 'list',
    data: invoice.paymentIntent
      ? [
          {
            id: newId('inpay'),
            object: 'invoice_payment',
            status: 'paid',
            payment: { type: 'payment_intent', payment_intent: invoice.paymentIntent },
          },
        ]
      : [],
  },
});

const eventJson = (event: StoredEvent) => ({
  id: event.id,
  object: 'event',
  type: event.type,
  account: event.account ?? undefined,
  created: event.created,
  livemode: false,
  data: { object: { id: event.objectId } },
});

// ---- Events, sent to the app's Connect webhook as Stripe sends them.

async function deliver(
  type: string,
  objectId: string,
  account: string | null,
  appOrigin: string | null,
): Promise<void> {
  const event: StoredEvent = { id: newId('evt'), type, account, objectId, created: seconds() };
  events.set(event.id, event);
  // Only connected accounts' events go to the installation's webhook; a platform's own keys have their own.
  if (!appOrigin || !account) return;
  const body = JSON.stringify(eventJson(event));
  try {
    const answer = await fetch(`${appOrigin}/api/webhooks/stripe`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'stripe-signature': signStripePayload(body, webhookSecret, seconds()),
      },
      body,
    });
    if (!answer.ok) console.error(`Stripe stub: the webhook answered ${answer.status} to ${type}`);
  } catch (error) {
    console.error(
      `Stripe stub: ${type} not delivered:`,
      error instanceof Error ? error.message : 'unknown',
    );
  }
}

// ---- The API.

/** The account a request acts for: the `Stripe-Account` header (Connect), or the account of a platform's own key. */
function scopeOf(request: IncomingMessage): string | null {
  const header = request.headers['stripe-account'];
  if (typeof header === 'string' && header) return header;
  const key = (request.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
  return keyAccounts.get(key) ?? null;
}

function found<T extends { account: string | null }>(
  map: Map<string, T>,
  id: string,
  scope: string | null,
): T {
  const value = map.get(id);
  // Another account's objects do not exist for this one, as on Stripe.
  if (!value || value.account !== scope) throw new Refusal(404, `No such object: '${id}'`);
  return value;
}

function required(params: URLSearchParams, name: string): string {
  const value = params.get(name);
  if (!value) throw new Refusal(400, `Missing required param: ${name}.`);
  return value;
}

function createSession(params: URLSearchParams, scope: string | null): Session {
  // Gone from Stripe's API since 2026-09-30.endive: a checkout that still sends it is refused.
  if ([...params.keys()].some((name) => name.startsWith('payment_method_types'))) {
    throw new Refusal(400, 'The `payment_method_types` parameter is no longer supported.');
  }
  required(params, 'allowed_payment_method_types[0]');
  const metadata: Record<string, string> = {};
  for (const [name, value] of params) {
    const key = /^metadata\[(.+)\]$/.exec(name)?.[1];
    if (key) metadata[key] = value;
  }
  let amountTotal = 0;
  let currency = '';
  for (let index = 0; params.has(`line_items[${index}][quantity]`); index += 1) {
    const item = `line_items[${index}]`;
    amountTotal +=
      Number(required(params, `${item}[price_data][unit_amount]`)) *
      Number(required(params, `${item}[quantity]`));
    currency = required(params, `${item}[price_data][currency]`);
  }
  const mode = required(params, 'mode');
  if (mode !== 'payment' && mode !== 'subscription') throw new Refusal(400, 'Invalid mode.');
  if (amountTotal <= 0) throw new Refusal(400, 'Missing required param: line_items.');
  const id = newId('cs_test');
  return {
    id,
    account: scope,
    mode,
    amountTotal,
    currency,
    customerEmail: params.get('customer_email'),
    metadata,
    returnUrl: required(params, 'return_url'),
    clientSecret: `${id}_secret_${randomUUID().replaceAll('-', '')}`,
    paymentIntent: null,
    subscription: null,
    method: 'card',
    ended: null,
  };
}

/** The student paid (e2e only): the payment, or the plan with its first installment, and Stripe's event. */
async function paySession(session: Session): Promise<void> {
  if (session.paymentIntent || session.subscription || session.ended) return;
  const appOrigin = originOf(session.returnUrl);
  const paymentIntent = newId('pi');
  const charge: Charge = {
    id: newId('ch'),
    account: session.account,
    paymentIntent,
    amount: session.amountTotal,
    amountRefunded: 0,
    appOrigin,
  };
  charges.set(charge.id, charge);
  if (session.mode === 'subscription') {
    const subscription: Subscription = {
      id: newId('sub'),
      account: session.account,
      status: 'active',
      startDate: seconds(),
      latestInvoice: newId('in'),
      cancelAt: null,
      appOrigin,
    };
    subscriptions.set(subscription.id, subscription);
    invoices.set(subscription.latestInvoice, {
      id: subscription.latestInvoice,
      account: session.account,
      subscription: subscription.id,
      paymentIntent,
      status: 'paid',
      amountPaid: session.amountTotal,
      amountRemaining: 0,
    });
    session.subscription = subscription.id;
  } else {
    session.paymentIntent = paymentIntent;
  }
  await deliver('checkout.session.completed', session.id, session.account, appOrigin);
}

type Answer = { status: number; json: unknown } | { status: 302; location: string };

async function route(request: IncomingMessage, url: URL, body: string): Promise<Answer> {
  const method = request.method ?? 'GET';
  const params = method === 'GET' ? url.searchParams : new URLSearchParams(body);
  const path = url.pathname.split('/').filter(Boolean);
  const scope = scopeOf(request);
  const ok = (json: unknown): Answer => ({ status: 200, json });
  const [first, second, third, fourth] = path;

  // e2e only: the creator finishes Stripe's onboarding, and comes back to the app.
  if (method === 'GET' && first === 'test' && second === 'onboarding' && third) {
    const account = accounts.get(third);
    const back = url.searchParams.get('return') ?? '';
    if (!account || !URL.canParse(back)) throw new Refusal(404, 'No such onboarding.');
    account.complete = true;
    await deliver('account.updated', account.id, account.id, account.appOrigin);
    return { status: 302, location: back };
  }
  // e2e only: the student pays the checkout; the answer is where Stripe.js would go next.
  if (
    method === 'POST' &&
    first === 'test' &&
    second === 'checkout' &&
    third === 'sessions' &&
    path[4] === 'pay'
  ) {
    const session = sessions.get(fourth ?? '');
    if (!session) throw new Refusal(404, 'No such checkout session.');
    session.method = params.get('method') ?? session.method;
    await paySession(session);
    return ok({ returnUrl: session.returnUrl.replace('{CHECKOUT_SESSION_ID}', session.id) });
  }
  // e2e only: an unpaid checkout runs out of time, or its delayed payment (e.g. a transfer) fails, and Stripe says so.
  if (
    method === 'POST' &&
    first === 'test' &&
    second === 'checkout' &&
    third === 'sessions' &&
    (path[4] === 'expire' || path[4] === 'fail')
  ) {
    const session = sessions.get(fourth ?? '');
    if (!session || session.paymentIntent || session.subscription) {
      throw new Refusal(404, 'No such unpaid checkout session.');
    }
    session.ended = path[4] === 'expire' ? 'expired' : 'failed';
    const type =
      session.ended === 'expired'
        ? 'checkout.session.expired'
        : 'checkout.session.async_payment_failed';
    await deliver(type, session.id, session.account, originOf(session.returnUrl));
    return ok({ status: session.ended });
  }
  // e2e only: the creator refunds part of a paid checkout in Stripe's dashboard (`amount` in minor units; the rest of
  // the charge without one), and Stripe announces it (PLAN 3 invoicing: a correction follows each refund).
  if (
    method === 'POST' &&
    first === 'test' &&
    second === 'checkout' &&
    third === 'sessions' &&
    path[4] === 'refund'
  ) {
    const session = sessions.get(fourth ?? '');
    const charge = [...charges.values()].find(
      (item) => session?.paymentIntent && item.paymentIntent === session.paymentIntent,
    );
    if (!charge) throw new Refusal(404, 'No such paid checkout session.');
    const amount = Number(params.get('amount') ?? charge.amount - charge.amountRefunded);
    if (!Number.isInteger(amount) || amount <= 0) throw new Refusal(400, 'Invalid amount.');
    const left = charge.amount - charge.amountRefunded;
    if (left > 0) makeRefund(charge, Math.min(left, amount));
    await deliver('charge.refunded', charge.id, charge.account, charge.appOrigin);
    return ok({ amountRefunded: charge.amountRefunded });
  }
  // e2e only: the payment's last refund did not reach the buyer after all, and Stripe announces it (ADR 0045).
  if (
    method === 'POST' &&
    first === 'test' &&
    second === 'payment_intents' &&
    path[3] === 'fail-refund'
  ) {
    const charge = [...charges.values()].find((item) => item.paymentIntent === third);
    const refund = [...refunds.values()].findLast((item) => item.paymentIntent === third);
    if (!charge || refund?.status !== 'succeeded') throw new Refusal(404, 'No such refund.');
    refund.status = 'failed';
    charge.amountRefunded -= refund.amount;
    await deliver('refund.failed', refund.id, charge.account, charge.appOrigin);
    return ok({ status: refund.status });
  }

  // e2e only: the buyer disputes the payment at their bank, or the bank decides (`status`, as Stripe names it); Stripe
  // announces it (ADR 0048).
  if (
    method === 'POST' &&
    first === 'test' &&
    second === 'payment_intents' &&
    path[3] === 'dispute'
  ) {
    const charge = [...charges.values()].find((item) => item.paymentIntent === third);
    if (!charge) throw new Refusal(404, 'No such payment.');
    const known = [...disputes.values()].findLast((item) => item.paymentIntent === third);
    const dispute: Dispute = known ?? {
      id: newId('dp'),
      account: charge.account,
      paymentIntent: charge.paymentIntent,
      amount: charge.amount,
      status: '',
      created: seconds(),
    };
    dispute.status = required(params, 'status');
    disputes.set(dispute.id, dispute);
    const ended = dispute.status === 'won' || dispute.status === 'lost';
    const type = !known ? 'created' : ended ? 'closed' : 'updated';
    await deliver(`charge.dispute.${type}`, dispute.id, charge.account, charge.appOrigin);
    return ok(disputeJson(dispute));
  }

  // e2e only: Stripe cannot charge the plan's next installment (`amount` in minor units); the answer names its invoice.
  if (
    method === 'POST' &&
    first === 'test' &&
    second === 'checkout' &&
    third === 'sessions' &&
    path[4] === 'fail-installment'
  ) {
    const subscription = subscriptions.get(sessions.get(fourth ?? '')?.subscription ?? '');
    if (!subscription) throw new Refusal(404, 'No such installment plan.');
    const invoice: Invoice = {
      id: newId('in'),
      account: subscription.account,
      subscription: subscription.id,
      paymentIntent: null,
      status: 'open',
      amountPaid: 0,
      amountRemaining: Number(required(params, 'amount')),
    };
    invoices.set(invoice.id, invoice);
    const { account, appOrigin } = subscription;
    await deliver('invoice.payment_failed', invoice.id, account, appOrigin);
    return ok({ invoice: invoice.id });
  }
  // e2e only: Stripe's page of an invoice; opening it pays the invoice.
  if (method === 'GET' && first === 'test' && second === 'invoices' && third) {
    const invoice = invoices.get(third);
    if (invoice?.status !== 'open') throw new Refusal(404, 'No such open invoice.');
    const appOrigin = subscriptions.get(invoice.subscription)?.appOrigin ?? null;
    const { account, amountRemaining: amount } = invoice;
    const paymentIntent = newId('pi');
    const charge = {
      id: newId('ch'),
      account,
      paymentIntent,
      amount,
      amountRefunded: 0,
      appOrigin,
    };
    charges.set(charge.id, charge);
    Object.assign(invoice, {
      paymentIntent,
      status: 'paid',
      amountPaid: amount,
      amountRemaining: 0,
    });
    await deliver('invoice.paid', invoice.id, account, appOrigin);
    return ok({ status: 'paid' });
  }

  if (first !== 'v1') throw new Refusal(404, 'Unrecognized request URL.');
  const resource = path.slice(1).join('/');
  const id = path.at(-1) ?? '';

  if (method === 'POST' && resource === 'accounts') {
    const account: Account = {
      id: newId('acct'),
      tenantId: params.get('metadata[tenant_id]'),
      complete: false,
      appOrigin: null,
    };
    accounts.set(account.id, account);
    return ok(accountJson(account));
  }
  if (method === 'GET' && second === 'accounts' && path.length === 3) {
    const account = accounts.get(id);
    if (!account) throw new Refusal(404, `No such account: '${id}'`);
    return ok(accountJson(account));
  }
  if (method === 'GET' && resource === 'account') {
    // A platform's own test key: its own account, ready to take payments.
    const key = (request.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
    if (!key.startsWith('sk_test_')) throw new Refusal(401, 'Invalid API Key provided.');
    let accountId = keyAccounts.get(key);
    if (!accountId) {
      accountId = newId('acct');
      accounts.set(accountId, { id: accountId, tenantId: null, complete: true, appOrigin: null });
      keyAccounts.set(key, accountId);
    }
    return ok(accountJson(accounts.get(accountId) as Account));
  }
  if (method === 'POST' && resource === 'account_links') {
    const account = accounts.get(required(params, 'account'));
    if (!account) throw new Refusal(404, 'No such account.');
    const back = required(params, 'return_url');
    account.appOrigin = originOf(back);
    return ok({
      object: 'account_link',
      url: `${origin}/test/onboarding/${account.id}?return=${encodeURIComponent(back)}`,
      expires_at: seconds() + 300,
    });
  }
  if (method === 'POST' && resource === 'checkout/sessions') {
    const session = createSession(params, scope);
    sessions.set(session.id, session);
    // An account the stub forgot (it keeps nothing between runs; the e2e database does) is known again from its
    // checkout's metadata, so its later events (e.g. a refund's) still reach its platform's webhook.
    const tenantId = session.metadata.tenant_id;
    if (scope && tenantId && !accounts.has(scope)) {
      accounts.set(scope, {
        id: scope,
        tenantId,
        complete: true,
        appOrigin: originOf(session.returnUrl),
      });
    }
    return ok(sessionJson(session));
  }
  if (method === 'POST' && second === 'checkout' && path[4] === 'expire') {
    const session = found(sessions, fourth ?? '', scope);
    if (session.paymentIntent || session.subscription || session.ended) {
      throw new Refusal(400, 'Only Checkout Sessions with a status of open can be expired.');
    }
    session.ended = 'expired';
    const { id: sessionId, account } = session;
    await deliver('checkout.session.expired', sessionId, account, originOf(session.returnUrl));
    return ok(sessionJson(session));
  }
  if (method === 'GET' && second === 'checkout' && path.length === 4) {
    const expand = [...url.searchParams]
      .filter(([key]) => key.startsWith('expand['))
      .map(([, value]) => value);
    return ok(sessionJson(found(sessions, id, scope), expand));
  }
  if (second === 'subscriptions' && path.length === 3) {
    const subscription = found(subscriptions, id, scope);
    if (method === 'POST' && params.has('cancel_at')) {
      subscription.cancelAt = Number(params.get('cancel_at'));
    }
    if (method === 'DELETE' && subscription.status !== 'canceled') {
      subscription.status = 'canceled';
      await deliver(
        'customer.subscription.deleted',
        subscription.id,
        subscription.account,
        subscription.appOrigin,
      );
    }
    return ok(subscriptionJson(subscription));
  }
  if (method === 'GET' && resource === 'invoices') {
    const data = [...invoices.values()].filter(
      (invoice) =>
        invoice.account === scope &&
        invoice.subscription === params.get('subscription') &&
        invoice.status === params.get('status'),
    );
    return ok({ object: 'list', has_more: false, data: data.reverse().map(invoiceJson) });
  }
  if (method === 'POST' && second === 'invoices' && fourth === 'void') {
    const invoice = found(invoices, third ?? '', scope);
    if (invoice.status !== 'open') throw new Refusal(400, 'The invoice is not open.');
    invoice.status = 'void';
    return ok(invoiceJson(invoice));
  }
  if (method === 'GET' && second === 'invoices' && path.length === 3) {
    return ok(invoiceJson(found(invoices, id, scope)));
  }
  if (method === 'POST' && resource === 'refunds') {
    const paymentIntent = required(params, 'payment_intent');
    const charge = [...charges.values()].find(
      (item) => item.paymentIntent === paymentIntent && item.account === scope,
    );
    if (!charge) throw new Refusal(404, `No such payment_intent: '${paymentIntent}'`);
    const key = request.headers['idempotency-key'];
    const repeated = typeof key === 'string' ? refundsByKey.get(key) : undefined;
    if (repeated) return ok(refundJson(repeated));
    const left = charge.amount - charge.amountRefunded;
    if (left <= 0) throw new Refusal(400, `Charge ${charge.id} has already been refunded.`);
    // A partial refund names its amount; without one Stripe refunds what is left.
    const amount = Number(params.get('amount') ?? left);
    if (!Number.isInteger(amount) || amount <= 0) throw new Refusal(400, 'Invalid amount.');
    if (amount > left) {
      throw new Refusal(400, `Refund amount is greater than unrefunded amount on charge.`);
    }
    const refund = makeRefund(charge, amount);
    if (typeof key === 'string') refundsByKey.set(key, refund);
    await deliver('charge.refunded', charge.id, charge.account, charge.appOrigin);
    return ok(refundJson(refund));
  }
  if (method === 'GET' && resource === 'refunds') {
    const data = [...refunds.values()].filter(
      (refund) => refund.account === scope && refund.paymentIntent === params.get('payment_intent'),
    );
    return ok({ object: 'list', has_more: false, data: data.reverse().map(refundJson) });
  }
  if (method === 'GET' && resource === 'disputes') {
    const data = [...disputes.values()].filter(
      (item) => item.account === scope && item.paymentIntent === params.get('payment_intent'),
    );
    return ok({ object: 'list', has_more: false, data: data.reverse().map(disputeJson) });
  }
  if (method === 'GET' && second === 'disputes' && path.length === 3) {
    return ok(disputeJson(found(disputes, id, scope)));
  }
  if (method === 'GET' && second === 'refunds' && path.length === 3) {
    return ok(refundJson(found(refunds, id, scope)));
  }
  if (method === 'GET' && second === 'events' && path.length === 3) {
    return ok(eventJson(found(events, id, scope)));
  }
  if (method === 'GET' && second === 'charges' && path.length === 3) {
    return ok(chargeJson(found(charges, id, scope)));
  }
  throw new Refusal(404, `Unrecognized request URL (${method}: ${url.pathname}).`);
}

async function bodyOf(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk as Uint8Array));
  return Buffer.concat(chunks).toString('utf8');
}

function send(response: ServerResponse, answer: Answer, cors: boolean): void {
  const headers: Record<string, string> = cors ? { 'access-control-allow-origin': '*' } : {};
  if ('location' in answer) {
    response.writeHead(302, { ...headers, location: answer.location }).end();
    return;
  }
  response
    .writeHead(answer.status, {
      ...headers,
      'content-type': 'application/json',
      'request-id': newId('req'),
    })
    .end(JSON.stringify(answer.json));
}

createServer((request, response) => {
  const url = new URL(request.url ?? '/', origin);
  // The browser pays from the platform's address (e2e): the test paths answer any origin.
  const cors = url.pathname.startsWith('/test/');
  if (url.pathname === '/health') {
    response.writeHead(200).end('ok');
    return;
  }
  if (request.method === 'OPTIONS' && cors) {
    response
      .writeHead(204, {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'GET, POST',
        // The e2e browsers send their own headers (e.g. x-forwarded-for) with every request.
        'access-control-allow-headers':
          request.headers['access-control-request-headers'] ?? 'content-type',
      })
      .end();
    return;
  }
  bodyOf(request)
    .then((body) => route(request, url, body))
    .then((answer) => send(response, answer, cors))
    .catch((error: unknown) => {
      const status = error instanceof Refusal ? error.status : 500;
      const message = error instanceof Error ? error.message : 'Stub failure';
      send(response, { status, json: { error: { type: 'invalid_request_error', message } } }, cors);
    });
}).listen(port, () => {
  console.log(`Stripe stub listening on ${origin}`);
});

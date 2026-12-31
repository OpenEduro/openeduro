import Stripe from 'stripe';
import {
  StripeRefused,
  StripeUnreachable,
  type CheckoutView,
  type DisputeView,
  type InvoiceView,
  type RefundView,
  type StripeGateway,
  type StripeScope,
} from './gateway';
import { installmentsEnd, type StripeAccountView } from './rules';

/** More unpaid installments than any plan has. */
const INVOICES_MAX = 100;
/** More refunds of one payment than any order has. */
const REFUNDS_MAX = 1_000;
/** More disputes of one payment than any payment has. */
const DISPUTES_MAX = 100;

/**
 * Stripe's dispute statuses (ADR 0048). The merchant appeals a dispute after losing it, so until an appeal is won the
 * money is with the buyer. A status Stripe adds later counts as open: shown, and no access closes.
 * `prevented` is not here: whether it cost the creator money is read from the dispute (`disputeState`).
 */
const DISPUTE_STATES: Record<string, DisputeView['state']> = {
  warning_needs_response: 'inquiry',
  warning_under_review: 'inquiry',
  needs_response: 'open',
  under_review: 'open',
  lost: 'lost',
  appeal_needs_response: 'lost',
  appeal_under_review: 'lost',
  won: 'closed',
  warning_closed: 'closed',
};

/**
 * Stripe settled a `prevented` dispute before the bank opened it, and does not document whether the money went back as a
 * refund (then `charge.refunded` tells) or with the dispute itself: the dispute's own balance transactions say.
 */
function disputeState({
  status,
  balance_transactions: moves,
}: Stripe.Dispute): DisputeView['state'] {
  if (status !== 'prevented') return DISPUTE_STATES[status] ?? 'open';
  return moves.reduce((sum, { amount }) => sum + amount, 0) < 0 ? 'lost' : 'closed';
}

/**
 * For calls made while an order is locked (refunds and stopping a plan): Stripe's client waits 80 seconds and tries
 * three times by default, and everything else about the order would wait with it (ADR 0045).
 */
const WHILE_LOCKED = { timeout: 10_000, maxNetworkRetries: 1 } as const;

/**
 * The Stripe gateway over the `stripe` package (ADR 0030): the installation's Connect platform key with the
 * `Stripe-Account` header for connected accounts, or a platform's own secret key. `apiUrl` points it at a local stub
 * (e2e only). Every charge is a direct charge on the creator's account, with no application fee.
 */
export function createStripeGateway({
  platformSecretKey,
  apiUrl = null,
}: {
  /** STRIPE_SECRET_KEY: the installation's Connect platform; null without one. */
  platformSecretKey: string | null;
  apiUrl?: string | null;
}): StripeGateway {
  const clients = new Map<string, Stripe>();
  const server = apiUrl ? new URL(apiUrl) : null;
  const client = (key: string): Stripe => {
    let found = clients.get(key);
    if (!found) {
      found = new Stripe(key, {
        httpClient: Stripe.createFetchHttpClient(),
        maxNetworkRetries: 2,
        ...(server
          ? {
              host: server.hostname,
              port: server.port,
              protocol: server.protocol === 'https:' ? 'https' : 'http',
            }
          : {}),
      });
      clients.set(key, found);
    }
    return found;
  };
  const platform = (): Stripe => {
    if (!platformSecretKey) throw new StripeRefused('The installation is no Connect platform');
    return client(platformSecretKey);
  };
  /** The client and request options of a scope. */
  const of = (scope: StripeScope): [Stripe, Stripe.RequestOptions] =>
    scope.mode === 'connect'
      ? [platform(), { stripeAccount: scope.account }]
      : [client(scope.secretKey), {}];

  async function call<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (
        error instanceof Stripe.errors.StripeConnectionError ||
        error instanceof Stripe.errors.StripeAPIError ||
        error instanceof Stripe.errors.StripeRateLimitError
      ) {
        throw new StripeUnreachable(error.message);
      }
      if (error instanceof Stripe.errors.StripeError) {
        // Callers only say that payments do not work now, so the reason is kept here. Never Stripe's message: it may
        // quote personal data or part of a key; the request id finds it in Stripe's dashboard.
        console.error('Stripe refused a request:', {
          type: error.type,
          code: error.code,
          param: error.param,
          requestId: error.requestId,
        });
        throw new StripeRefused(error.message);
      }
      throw error;
    }
  }

  const idOf = (value: string | { id: string } | null | undefined): string | null =>
    typeof value === 'string' ? value : (value?.id ?? null);

  const accountView = (account: Stripe.Account): StripeAccountView => ({
    id: account.id,
    tenantId: account.metadata?.tenant_id ?? null,
    detailsSubmitted: account.details_submitted ?? false,
    chargesEnabled: account.charges_enabled ?? false,
    payoutsEnabled: account.payouts_enabled ?? false,
    currentlyDue: account.requirements?.currently_due ?? [],
    pastDue: account.requirements?.past_due ?? [],
    pendingVerification: account.requirements?.pending_verification ?? [],
    disabledReason: account.requirements?.disabled_reason ?? null,
    capabilities: Object.fromEntries(
      Object.entries(account.capabilities ?? {}).map(([name, status]) => [name, String(status)]),
    ),
  });

  /** The payment intent of an invoice's payment (Stripe's invoice payments, API 2025 onwards). */
  const invoicePaymentIntent = (invoice: Stripe.Invoice): string | null => {
    const payment = invoice.payments?.data.find((item) => item.status === 'paid');
    return idOf(payment?.payment.payment_intent);
  };

  const refundView = (refund: Stripe.Refund): RefundView => ({
    id: refund.id,
    paymentIntentId: idOf(refund.payment_intent),
    amount: refund.amount,
    status:
      refund.status === 'succeeded'
        ? 'succeeded'
        : refund.status === 'failed' || refund.status === 'canceled'
          ? 'failed'
          : 'pending',
  });

  const disputeView = (dispute: Stripe.Dispute): DisputeView => ({
    id: dispute.id,
    paymentIntentId: idOf(dispute.payment_intent),
    amount: dispute.amount,
    state: disputeState(dispute),
    createdAt: new Date(dispute.created * 1000),
  });

  const invoiceView = (invoice: Stripe.Invoice, id: string): InvoiceView => ({
    id: invoice.id ?? id,
    subscriptionId: idOf(invoice.parent?.subscription_details?.subscription),
    paymentIntentId: invoicePaymentIntent(invoice),
    amountPaid: invoice.amount_paid,
    paid: invoice.status === 'paid',
    open: invoice.status === 'open',
    amountDue: invoice.amount_remaining,
    hostedUrl: invoice.hosted_invoice_url ?? null,
  });

  /**
   * How a paid session was paid: its payment's method type when Stripe gave the payment expanded; an installment
   * plan is paid by card only (`methodsFor`).
   */
  const methodOf = (session: Stripe.Checkout.Session, subscriptionId: string | null) => {
    const intent = session.payment_intent;
    const method = typeof intent === 'object' ? intent?.payment_method : null;
    if (method && typeof method === 'object') return method.type;
    return subscriptionId ? 'card' : null;
  };

  const sessionView = async (
    stripe: Stripe,
    options: Stripe.RequestOptions,
    session: Stripe.Checkout.Session,
  ): Promise<CheckoutView> => {
    let paymentIntentId = idOf(session.payment_intent);
    const subscriptionId = idOf(session.subscription);
    const paid = session.payment_status === 'paid';
    if (paid && !paymentIntentId && subscriptionId) {
      const subscription = await stripe.subscriptions.retrieve(subscriptionId, {}, options);
      const invoiceId = idOf(subscription.latest_invoice);
      if (invoiceId) {
        const invoice = await stripe.invoices.retrieve(
          invoiceId,
          { expand: ['payments'] },
          options,
        );
        paymentIntentId = invoicePaymentIntent(invoice);
      }
    }
    return {
      id: session.id,
      clientSecret: session.client_secret ?? null,
      status:
        session.status === 'complete'
          ? 'complete'
          : session.status === 'expired'
            ? 'expired'
            : 'open',
      paid,
      orderId: session.metadata?.order_id ?? null,
      paymentIntentId,
      subscriptionId,
      amountPaid: paid ? (session.amount_total ?? 0) : 0,
      paymentMethod: paid ? methodOf(session, subscriptionId) : null,
    };
  };

  return {
    createAccount: ({ tenantId, email }) =>
      call(async () => {
        const account = await platform().accounts.create({
          // The creator's own account: full dashboard, fees and losses theirs (ADR 0030).
          controller: {
            fees: { payer: 'account' },
            losses: { payments: 'stripe' },
            stripe_dashboard: { type: 'full' },
          },
          ...(email ? { email } : {}),
          capabilities: {
            card_payments: { requested: true },
            blik_payments: { requested: true },
            p24_payments: { requested: true },
          },
          metadata: { tenant_id: tenantId },
        });
        return { id: account.id };
      }),
    accountLink: (account, urls) =>
      call(async () => {
        const link = await platform().accountLinks.create({
          account,
          refresh_url: urls.refresh,
          return_url: urls.return,
          type: 'account_onboarding',
        });
        return link.url;
      }),
    retrieveAccount: (scope) =>
      call(async () => {
        if (scope.mode === 'connect') {
          return accountView(await platform().accounts.retrieve(scope.account));
        }
        // A platform's own keys: its own account.
        return accountView(await client(scope.secretKey).accounts.retrieveCurrent());
      }),
    createCheckout: (scope, request) =>
      call(async () => {
        const [stripe, options] = of(scope);
        const currency = request.currency.toLowerCase();
        const product = { name: request.name };
        const metadata = { order_id: request.orderId, tenant_id: request.tenantId };
        const base = {
          ui_mode: 'elements' as const,
          customer_email: request.email,
          allowed_payment_method_types: [...request.methods],
          metadata,
          return_url: request.returnUrl,
          // Checked here: spread into a call below, a parameter the API dropped would pass unseen.
        } satisfies Stripe.Checkout.SessionCreateParams;
        const plan = request.installments;
        const session = plan
          ? await stripe.checkout.sessions.create(
              {
                ...base,
                mode: 'subscription',
                line_items: [
                  {
                    price_data: {
                      currency,
                      unit_amount: plan.rest,
                      recurring: { interval: 'month' },
                      product_data: product,
                    },
                    quantity: 1,
                  },
                  // What does not divide is paid with the first installment.
                  ...(plan.first > plan.rest
                    ? [
                        {
                          price_data: {
                            currency,
                            unit_amount: plan.first - plan.rest,
                            product_data: product,
                          },
                          quantity: 1,
                        },
                      ]
                    : []),
                ],
                subscription_data: { metadata },
              },
              options,
            )
          : await stripe.checkout.sessions.create(
              {
                ...base,
                mode: 'payment',
                // Free items stay in the order only: Stripe charges the lines that cost something.
                line_items: request.items
                  .filter((item) => item.amount > 0)
                  .map((item) => ({
                    price_data: {
                      currency,
                      unit_amount: item.amount,
                      product_data: { name: item.name },
                    },
                    quantity: 1,
                  })),
                payment_intent_data: { metadata },
              },
              options,
            );
        return sessionView(stripe, options, session);
      }),
    retrieveCheckout: (scope, id) =>
      call(async () => {
        const [stripe, options] = of(scope);
        return sessionView(
          stripe,
          options,
          await stripe.checkout.sessions.retrieve(
            id,
            { expand: ['payment_intent.payment_method'] },
            options,
          ),
        );
      }),
    expireCheckout: (scope, id) =>
      call(async () => {
        const [stripe, options] = of(scope);
        await stripe.checkout.sessions.expire(id, {}, { ...options, ...WHILE_LOCKED });
      }),
    limitInstallments: (scope, subscriptionId, count) =>
      call(async () => {
        const [stripe, options] = of(scope);
        const subscription = await stripe.subscriptions.retrieve(subscriptionId, {}, options);
        // Ends halfway into the month after the last installment: no further invoice, no proration.
        const anchor = subscription.billing_cycle_anchor || subscription.start_date;
        const end = installmentsEnd(new Date(anchor * 1000), count);
        await stripe.subscriptions.update(
          subscriptionId,
          { cancel_at: Math.floor(end.getTime() / 1000), proration_behavior: 'none' },
          options,
        );
      }),
    refund: (scope, { paymentIntentId, amount, reason, idempotencyKey }) =>
      call(async () => {
        const [stripe, options] = of(scope);
        return refundView(
          await stripe.refunds.create(
            { payment_intent: paymentIntentId, amount, ...(reason ? { reason } : {}) },
            { ...options, ...WHILE_LOCKED, idempotencyKey },
          ),
        );
      }),
    retrieveRefund: (scope, id) =>
      call(async () => {
        const [stripe, options] = of(scope);
        return refundView(await stripe.refunds.retrieve(id, {}, options));
      }),
    listRefunds: (scope, paymentIntentId) =>
      call(async () => {
        const [stripe, options] = of(scope);
        const refunds = await stripe.refunds
          .list({ payment_intent: paymentIntentId, limit: 100 }, { ...options, ...WHILE_LOCKED })
          .autoPagingToArray({ limit: REFUNDS_MAX });
        // Stripe lists the newest first.
        return refunds.map(refundView).reverse();
      }),
    retrieveDispute: (scope, id) =>
      call(async () => {
        const [stripe, options] = of(scope);
        return disputeView(await stripe.disputes.retrieve(id, {}, options));
      }),
    listDisputes: (scope, paymentIntentId) =>
      call(async () => {
        const [stripe, options] = of(scope);
        const { data } = await stripe.disputes.list(
          { payment_intent: paymentIntentId, limit: DISPUTES_MAX },
          { ...options, ...WHILE_LOCKED },
        );
        return data.map(disputeView);
      }),
    cancelSubscription: (scope, subscriptionId) =>
      call(async () => {
        const [stripe, options] = of(scope);
        await stripe.subscriptions.cancel(subscriptionId, {}, { ...options, ...WHILE_LOCKED });
      }),
    retrieveEvent: (scope, id) =>
      call(async () => {
        const [stripe, options] = of(scope);
        const event = await stripe.events.retrieve(id, {}, options);
        const object = event.data.object as { id?: string };
        return { id: event.id, type: event.type, objectId: object.id ?? '' };
      }),
    retrieveCharge: (scope, id) =>
      call(async () => {
        const [stripe, options] = of(scope);
        const charge = await stripe.charges.retrieve(id, {}, options);
        return { paymentIntentId: idOf(charge.payment_intent) };
      }),
    retrieveSubscription: (scope, id) =>
      call(async () => {
        const [stripe, options] = of(scope);
        const subscription = await stripe.subscriptions.retrieve(
          id,
          {},
          { ...options, ...WHILE_LOCKED },
        );
        return { id: subscription.id, status: subscription.status };
      }),
    retrieveInvoice: (scope, id) =>
      call(async () => {
        const [stripe, options] = of(scope);
        return invoiceView(
          await stripe.invoices.retrieve(id, { expand: ['payments'] }, options),
          id,
        );
      }),
    openInvoices: (scope, subscriptionId) =>
      call(async () => {
        const [stripe, options] = of(scope);
        const { data } = await stripe.invoices.list(
          { subscription: subscriptionId, status: 'open', limit: INVOICES_MAX },
          { ...options, ...WHILE_LOCKED },
        );
        // Stripe lists the newest first.
        return data.map((invoice) => invoiceView(invoice, invoice.id ?? '')).reverse();
      }),
    voidInvoice: (scope, id) =>
      call(async () => {
        const [stripe, options] = of(scope);
        await stripe.invoices.voidInvoice(id, {}, { ...options, ...WHILE_LOCKED });
      }),
    keepPayingCard: (scope, subscriptionId) =>
      call(async () => {
        const [stripe, options] = of(scope);
        await stripe.subscriptions.update(
          subscriptionId,
          { payment_settings: { save_default_payment_method: 'on_subscription' } },
          options,
        );
      }),
  };
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * The installation's Stripe gateway from its environment: STRIPE_SECRET_KEY makes it a Connect platform (none: each
 * platform uses its own keys); STRIPE_API_URL points it at a local stub for e2e, and nothing else, so no key ever
 * goes to another address.
 */
export function stripeGatewayFromEnv(env: Record<string, string | undefined> = process.env): {
  gateway: StripeGateway;
  connect: boolean;
} {
  const platformSecretKey = env.STRIPE_SECRET_KEY?.trim() || null;
  const override = env.STRIPE_API_URL;
  let apiUrl: string | null = null;
  if (override) {
    const url = URL.canParse(override) ? new URL(override) : null;
    if (!url || url.protocol !== 'http:' || !LOOPBACK.has(url.hostname)) {
      throw new Error('STRIPE_API_URL may only point at a local stub (http://localhost:<port>)');
    }
    apiUrl = url.origin;
  }
  return {
    gateway: createStripeGateway({ platformSecretKey, apiUrl }),
    connect: platformSecretKey !== null,
  };
}

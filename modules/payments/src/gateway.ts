import type { Currency, PaymentMethod, StripeAccountView } from './rules';

/**
 * Who a Stripe call acts for (ADR 0030): a connected account through the installation's Connect platform (its key and
 * the `Stripe-Account` header), or a platform's own Stripe account with its own secret key. Either way charges are
 * direct charges on the creator's account, with no application fee.
 */
export type StripeScope =
  { mode: 'connect'; account: string } | { mode: 'keys'; secretKey: string };

/** A cart paid at once, or in monthly installments by card (the first taking what does not divide). */
export interface CheckoutRequest {
  orderId: string;
  tenantId: string;
  currency: Currency;
  email: string;
  /** What the student sees on a payment in installments: the items' titles. */
  name: string;
  /** The cart's total. */
  amount: number;
  /** The cart's items, each a line of a payment at once. */
  items: readonly { name: string; amount: number }[];
  installments: { count: number; first: number; rest: number } | null;
  methods: readonly PaymentMethod[];
  /** Where Stripe sends the student back after a redirect (Przelewy24, 3-D Secure). */
  returnUrl: string;
}

export interface CheckoutView {
  id: string;
  /** For the Payment Element on the checkout page; null once the session is complete. */
  clientSecret: string | null;
  status: 'open' | 'complete' | 'expired';
  paid: boolean;
  orderId: string | null;
  paymentIntentId: string | null;
  subscriptionId: string | null;
  amountPaid: number;
  /** How it was paid, as Stripe names the payment method's type (`card`, `blik`, `p24`, …); null until paid. */
  paymentMethod: string | null;
}

/** Part of a payment given back; Stripe's own reason, or none. */
export interface RefundRequest {
  paymentIntentId: string;
  amount: number;
  reason: 'requested_by_customer' | 'duplicate' | 'fraudulent' | null;
  /** The same refund asked again (a retried request) is made once. */
  idempotencyKey: string;
}

export interface ChargeView {
  paymentIntentId: string | null;
}

/**
 * A refund as Stripe has it now. `pending` covers everything on its way (BLIK and Przelewy24 refunds take up to days);
 * `failed` also covers a cancelled one: the money is back on the creator's Stripe balance.
 */
export interface RefundView {
  id: string;
  paymentIntentId: string | null;
  amount: number;
  status: 'pending' | 'succeeded' | 'failed';
}

/**
 * A payment the buyer disputed at their bank (ADR 0048). `inquiry`: the bank only asks, the money stays; `open`: Stripe
 * took the money until the bank decides; `lost`: it went back to the buyer; `closed`: won, or it ended without a loss.
 */
export interface DisputeView {
  id: string;
  paymentIntentId: string | null;
  amount: number;
  state: 'inquiry' | 'open' | 'lost' | 'closed';
  createdAt: Date;
}

export interface SubscriptionView {
  id: string;
  status: string;
}

export interface InvoiceView {
  id: string;
  subscriptionId: string | null;
  paymentIntentId: string | null;
  amountPaid: number;
  paid: boolean;
  /** Waits to be paid: neither paid nor voided. */
  open: boolean;
  /** What is left to pay. */
  amountDue: number;
  /** Stripe's page where it can be paid with any card. */
  hostedUrl: string | null;
}

/** An event as Stripe keeps it: the module reads the object again, never trusting the delivered body. */
export interface EventView {
  id: string;
  type: string;
  objectId: string;
}

/**
 * The few Stripe calls the module makes (ADR 0030). `apps/web` gives the real one (the `stripe` package); tests and
 * the e2e stub give fakes. Every call that touches money acts for one scope.
 */
export interface StripeGateway {
  /** A new account for a platform under the installation's Connect platform: full dashboard, the creator pays fees. */
  createAccount(input: { tenantId: string; email: string | null }): Promise<{ id: string }>;
  /** Stripe's onboarding for that account. */
  accountLink(account: string, urls: { refresh: string; return: string }): Promise<string>;
  retrieveAccount(scope: StripeScope): Promise<StripeAccountView>;
  createCheckout(scope: StripeScope, request: CheckoutRequest): Promise<CheckoutView>;
  retrieveCheckout(scope: StripeScope, id: string): Promise<CheckoutView>;
  /** Nobody can pay the open checkout any more; refused when it is no longer open. */
  expireCheckout(scope: StripeScope, id: string): Promise<void>;
  /** Ends a subscription after `count` monthly payments (an installment plan). */
  limitInstallments(scope: StripeScope, subscriptionId: string, count: number): Promise<void>;
  refund(scope: StripeScope, request: RefundRequest): Promise<RefundView>;
  retrieveRefund(scope: StripeScope, id: string): Promise<RefundView>;
  /** Every refund of a payment, the earliest first. */
  listRefunds(scope: StripeScope, paymentIntentId: string): Promise<RefundView[]>;
  retrieveDispute(scope: StripeScope, id: string): Promise<DisputeView>;
  /** Every dispute of a payment. */
  listDisputes(scope: StripeScope, paymentIntentId: string): Promise<DisputeView[]>;
  cancelSubscription(scope: StripeScope, subscriptionId: string): Promise<void>;
  retrieveEvent(scope: StripeScope, id: string): Promise<EventView>;
  retrieveCharge(scope: StripeScope, id: string): Promise<ChargeView>;
  retrieveSubscription(scope: StripeScope, id: string): Promise<SubscriptionView>;
  retrieveInvoice(scope: StripeScope, id: string): Promise<InvoiceView>;
  /** The subscription's invoices that wait to be paid, the oldest first. */
  openInvoices(scope: StripeScope, subscriptionId: string): Promise<InvoiceView[]>;
  /** Nobody can pay the invoice any more. */
  voidInvoice(scope: StripeScope, id: string): Promise<void>;
  /** The card that pays an invoice of the subscription is charged for the next ones too (off by default). */
  keepPayingCard(scope: StripeScope, subscriptionId: string): Promise<void>;
}

/** Stripe refused the call: wrong keys, a missing permission, an invalid request. */
export class StripeRefused extends Error {
  constructor(message = 'Stripe refused the request') {
    super(message);
    this.name = 'StripeRefused';
  }
}

/** Stripe did not answer (network, timeout, its own error). */
export class StripeUnreachable extends Error {
  constructor(message = 'Stripe did not answer') {
    super(message);
    this.name = 'StripeUnreachable';
  }
}

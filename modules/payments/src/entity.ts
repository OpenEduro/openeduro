import { randomUUID } from 'node:crypto';
import { defineEntity, p } from '@mikro-orm/core';
import { tenantProperties, tenantScoped } from '@openeduro/db';
import type { DisputeView, RefundView } from './gateway';

const id = () =>
  p
    .uuid()
    .primary()
    .onCreate(() => randomUUID());
const createdAt = () =>
  p
    .datetime()
    .defaultRaw('current_timestamp')
    .onCreate(() => new Date());

/**
 * A platform's Stripe account (ADR 0030): linked under the installation's Connect platform (`connect`), or reached
 * with the platform's own keys (`keys`, sealed with ENCRYPTION_KEY). One per platform. Its state and the payment
 * methods it can take are kept from Stripe's last answer.
 */
export const PaymentAccount = defineEntity({
  name: 'PaymentAccount',
  tableName: 'payment_account',
  ...tenantScoped,
  uniques: [{ properties: ['tenantId'] }],
  properties: {
    id: id(),
    ...tenantProperties,
    mode: p.string().length(8),
    /** The connected account (`acct_…`) in `connect` mode; the platform's own account in `keys` mode. */
    stripeAccountId: p.string().length(255).nullable(),
    state: p.string().length(16),
    methods: p.json<string[]>(),
    /** `keys` mode only. */
    publishableKey: p.string().length(255).nullable(),
    sealedSecretKey: p.text().nullable(),
    sealedWebhookSecret: p.text().nullable(),
    updatedAt: p
      .datetime()
      .defaultRaw('current_timestamp')
      .onCreate(() => new Date())
      .onUpdate(() => new Date()),
  },
});

/**
 * An order (PLAN 3): what a buyer pays for, in minor units with its currency (invariant 8), paid at once or in
 * monthly installments. Numbered per platform for the creator and the buyer ("Zamówienie #10482").
 */
export const PaymentOrder = defineEntity({
  name: 'PaymentOrder',
  tableName: 'payment_order',
  ...tenantScoped,
  uniques: [{ properties: ['tenantId', 'number'] }],
  properties: {
    id: id(),
    ...tenantProperties,
    number: p.integer(),
    status: p.string().length(24),
    currency: p.string().length(3),
    total: p.integer(),
    refunded: p.integer(),
    /** 1 for a payment at once. */
    installments: p.integer(),
    paidInstallments: p.integer(),
    /** The buyer's account (a student of the platform), and how they wrote their name and email at checkout. */
    buyerUserId: p.string().length(64).index(),
    buyerEmail: p.string().length(254),
    buyerName: p.string().length(120),
    checkoutSessionId: p.string().length(255).nullable().index(),
    subscriptionId: p.string().length(255).nullable().index(),
    /** The coupon the buyer used, as the coupons module wrote it (ADR 0034); null without one. */
    couponCode: p.string().length(20).nullable(),
    /** How it was paid, as Stripe names the method (`card`, `blik`, `p24`, …); null before ADR 0037 or unpaid. */
    method: p.string().length(32).nullable(),
    /**
     * A refund in part closed the buyer's access (ADR 0037): the order no longer pays for what it bought. A refund
     * of everything closes it through the status.
     */
    accessClosed: p.boolean().default(false),
    /** Since when a payment of the order is lost to a dispute at the buyer's bank (ADR 0048): it gives no access. */
    disputeLostAt: p.datetime().nullable(),
    /** Since when an installment is unpaid (ADR 0039): access is suspended 14 days later. Null when none is. */
    overdueSince: p.datetime().nullable(),
    /** When the student was told of the unpaid installment, and reminded before access is suspended. */
    overdueNotifiedAt: p.datetime().nullable(),
    overdueRemindedAt: p.datetime().nullable(),
    /** Who cancelled the installment plan in the panel (Better Auth's user id), or `STOPPED_BY_REFUND`; null when Stripe ended it. */
    canceledBy: p.string().length(64).nullable(),
    paidAt: p.datetime().nullable(),
    /** When it expired, failed or its installment plan was given up. */
    endedAt: p.datetime().nullable(),
    createdAt: createdAt(),
    updatedAt: p
      .datetime()
      .defaultRaw('current_timestamp')
      .onCreate(() => new Date())
      .onUpdate(() => new Date()),
  },
});

/** What an order pays for: a course (later also products), with its title and amount at the time of the order. */
export const PaymentOrderItem = defineEntity({
  name: 'PaymentOrderItem',
  tableName: 'payment_order_item',
  ...tenantScoped,
  properties: {
    id: id(),
    ...tenantProperties,
    order: () => p.manyToOne(PaymentOrder).deleteRule('cascade').index(),
    kind: p.string().length(16),
    refId: p.uuid(),
    title: p.string().length(200),
    /** What the item costs in this order: its price less `discount`. The items' amounts add up to the total. */
    amount: p.integer(),
    /** What a coupon took off the item's price (ADR 0034), so the price was `amount + discount`. */
    discount: p.integer().default(0),
    /** Its place in the cart (ADR 0032). */
    position: p.smallint().default(0),
  },
});

/** A dispute of a payment as it is kept with the payment (ADR 0048); `createdAt` as an ISO string. */
export type StoredDispute = Pick<DisputeView, 'id' | 'amount' | 'state'> & { createdAt: string };

/** A payment Stripe took for an order (the whole price, or one installment), and how much of it was refunded. */
export const PaymentCharge = defineEntity({
  name: 'PaymentCharge',
  tableName: 'payment_charge',
  ...tenantScoped,
  uniques: [{ properties: ['tenantId', 'paymentIntentId'] }],
  properties: {
    id: id(),
    ...tenantProperties,
    order: () => p.manyToOne(PaymentOrder).deleteRule('cascade').index(),
    paymentIntentId: p.string().length(255),
    amount: p.integer(),
    refunded: p.integer(),
    /** Stripe's disputes of it, and how much of it they lost for good (at most `amount`, ADR 0048). */
    disputes: p.json<StoredDispute[]>().defaultRaw("'[]'"),
    disputeLost: p.integer().default(0),
    createdAt: createdAt(),
  },
});

/** A Stripe event received for the platform: handled once, whatever Stripe delivers again (ADR 0030). */
export const PaymentEvent = defineEntity({
  name: 'PaymentEvent',
  tableName: 'payment_event',
  ...tenantScoped,
  uniques: [{ properties: ['tenantId', 'stripeEventId'] }],
  properties: {
    id: id(),
    ...tenantProperties,
    stripeEventId: p.string().length(255),
    type: p.string().length(100),
    processedAt: p.datetime().nullable(),
    createdAt: createdAt(),
  },
});

/** One of Stripe's refunds that make up a `PaymentRefund`. */
export type RefundPart = RefundView & { paymentIntentId: string };

/**
 * A refund of an order (ADR 0037): asked in the panel, or found in Stripe's dashboard when Stripe reports it. A panel
 * refund holds its amount from the moment it is asked, so two refunds never take the same money. `parts` are the
 * refunds Stripe made for it, one per payment, matched by Stripe's ids (ADR 0045); `confirmed` and `failed` are how
 * much of them succeeded and failed.
 */
export const PaymentRefund = defineEntity({
  name: 'PaymentRefund',
  tableName: 'payment_refund',
  ...tenantScoped,
  properties: {
    id: id(),
    ...tenantProperties,
    order: () => p.manyToOne(PaymentOrder).deleteRule('cascade').index(),
    amount: p.integer(),
    confirmed: p.integer(),
    failed: p.integer().default(0),
    parts: p.json<RefundPart[]>().defaultRaw("'[]'"),
    /** A `RefundReason`; null for a refund made in Stripe's dashboard. */
    reason: p.string().length(32).nullable(),
    note: p.string().length(300).nullable(),
    closeAccess: p.boolean(),
    /** It is what closed the order's access (`accessClosed`): access opens again if all of it fails (ADR 0045). */
    closedAccess: p.boolean().default(false),
    /** `panel` or `stripe`. */
    source: p.string().length(8),
    /** Who asked for it in the panel (Better Auth's user id). */
    requestedBy: p.string().length(64).nullable(),
    createdAt: createdAt(),
    /** When all of it that did not fail was given back. */
    confirmedAt: p.datetime().nullable(),
    /** When Stripe reported that it, or a part of it, failed: that money can be refunded again. */
    failedAt: p.datetime().nullable(),
    /** When the buyer was told (the refund email). */
    notifiedAt: p.datetime().nullable(),
  },
});

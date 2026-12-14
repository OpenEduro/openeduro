import { randomUUID } from 'node:crypto';
import { defineEntity, p } from '@mikro-orm/core';
import { tenantProperties, tenantScoped } from '@openeduro/db';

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
    buyerUserId: p.string().length(64),
    buyerEmail: p.string().length(254),
    buyerName: p.string().length(120),
    checkoutSessionId: p.string().length(255).nullable().index(),
    subscriptionId: p.string().length(255).nullable().index(),
    /** The coupon the buyer used, as the coupons module wrote it (ADR 0034); null without one. */
    couponCode: p.string().length(20).nullable(),
    paidAt: p.datetime().nullable(),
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

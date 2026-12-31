import { randomUUID } from 'node:crypto';
import { defineEntity, p } from '@mikro-orm/core';
import { tenantProperties, tenantScoped } from '@openeduro/db';
import type { ItemKind } from './rules';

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
 * A discount code of the platform (PLAN 3, ADR 0034): a whole percent or an amount in its currency, for everything,
 * all courses, all products or chosen items, for everyone or a list of emails, within its window and limits. Codes are
 * kept in capitals, so they are unique per platform whatever the case.
 */
export const Coupon = defineEntity({
  name: 'Coupon',
  tableName: 'coupon',
  ...tenantScoped,
  uniques: [{ properties: ['tenantId', 'code'] }],
  indexes: [{ properties: ['tenantId', 'userId'] }],
  properties: {
    id: id(),
    ...tenantProperties,
    code: p.string().length(20),
    /** `percent` or `amount`. */
    kind: p.string().length(8),
    value: p.integer(),
    /** For an amount and a minimum; null for a percent without a minimum. */
    currency: p.string().length(3).nullable(),
    appliesTo: p.string().length(8),
    /** The chosen courses and products when `appliesTo` is `items`. */
    items: p.json<{ kind: ItemKind; refId: string }[]>(),
    /** Lowercased; null for everyone. */
    emails: p.json<string[]>().nullable(),
    /** The one person (a Better Auth user) a personal coupon is for (ADR 0053); null for the creator's own coupons. */
    userId: p.uuid().nullable(),
    startsAt: p.datetime(),
    /** Null for no end; "Zakończ teraz" sets it to the moment. */
    endsAt: p.datetime().nullable(),
    usesMax: p.integer().nullable(),
    perPerson: p.smallint(),
    minimumAmount: p.integer().nullable(),
    createdAt: createdAt(),
    updatedAt: p
      .datetime()
      .defaultRaw('current_timestamp')
      .onCreate(() => new Date())
      .onUpdate(() => new Date()),
  },
});

/**
 * A coupon used by an order (D4): `pending` from the checkout's start, `paid` with the order, `returned` by a whole
 * refund. Paid uses and pending ones younger than 24 hours count against the coupon's limits.
 */
export const CouponUse = defineEntity({
  name: 'CouponUse',
  tableName: 'coupon_use',
  ...tenantScoped,
  uniques: [{ properties: ['tenantId', 'orderId'] }],
  properties: {
    id: id(),
    ...tenantProperties,
    coupon: () => p.manyToOne(Coupon).deleteRule('cascade').index(),
    /** Payments' order (its id only: this module never reads payments' tables). */
    orderId: p.uuid(),
    userId: p.string().length(64),
    /** Lowercased. */
    email: p.string().length(254),
    status: p.string().length(12),
    /** What the coupon took off the order. */
    discount: p.integer(),
    createdAt: createdAt(),
  },
});

/**
 * An offer "Dodaj do koszyka teraz" (D5): another course or product at a lower price, valid only in a cart that holds
 * `main`. At most two per course or product, in their `position`.
 */
export const CouponOffer = defineEntity({
  name: 'CouponOffer',
  tableName: 'coupon_offer',
  ...tenantScoped,
  uniques: [{ properties: ['tenantId', 'mainKind', 'mainRefId', 'kind', 'refId'] }],
  properties: {
    id: id(),
    ...tenantProperties,
    mainKind: p.string().length(16),
    mainRefId: p.uuid().index(),
    kind: p.string().length(16),
    refId: p.uuid(),
    amount: p.integer(),
    currency: p.string().length(3),
    description: p.string().length(200).nullable(),
    position: p.smallint(),
  },
});

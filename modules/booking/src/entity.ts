import { randomUUID } from 'node:crypto';
import { defineEntity, p } from '@mikro-orm/core';
import { tenantProperties, tenantScoped } from '@openeduro/db';
import type { DaysOff, OpenRange } from './rules';
import {
  ANSWER_MAX,
  CANCEL_REASON_MAX,
  CLIENT_EMAIL_MAX,
  CLIENT_NAME_MAX,
  LINK_MAX,
  MEETING_NAME_MAX,
  QUESTION_MAX,
} from './rules';

const id = () =>
  p
    .uuid()
    .primary()
    .onCreate(() => randomUUID());

/** When the platform takes meetings (mockup Availability, ADR 0058): one calendar for all its meeting types. */
export const BookingAvailability = defineEntity({
  name: 'BookingAvailability',
  tableName: 'booking_availability',
  ...tenantScoped,
  uniques: [{ properties: ['tenantId'] }],
  properties: {
    id: id(),
    ...tenantProperties,
    weekly: p.json<OpenRange[]>(),
    daysOff: p.json<DaysOff[]>(),
    /** Counts the saves, so a save from a stale form is refused. */
    revision: p.integer(),
  },
});

/** What can be booked: how long, for how much, where and on what terms. */
export const BookingType = defineEntity({
  name: 'BookingType',
  tableName: 'booking_type',
  ...tenantScoped,
  uniques: [{ properties: ['tenantId', 'slug'] }],
  properties: {
    id: id(),
    ...tenantProperties,
    name: p.string().length(MEETING_NAME_MAX),
    /** Its address under `/booking`, made from the first name and kept. */
    slug: p.string().length(100),
    minutes: p.integer(),
    /** Minor units; 0 is free. */
    priceAmount: p.integer(),
    priceCurrency: p.string().length(3),
    /** The break after each meeting. */
    bufferMinutes: p.integer(),
    noticeHours: p.integer(),
    /** Until how many hours before the meeting a change costs nothing (D5). */
    cancelHours: p.integer(),
    place: p.string().length(16),
    /** The link or the address. Only those who booked see it. */
    placeDetails: p.string().length(LINK_MAX),
    /** Asked before the meeting; empty for none. Never about health (invariant 10). */
    question: p.string().length(QUESTION_MAX),
    /** Off: nobody books it, except with a package they have. */
    active: p.boolean(),
    revision: p.integer(),
    createdAt: p.datetime(),
  },
});

/**
 * Meetings somebody has to book (D4): bought as a product, alone or in a bundle, or given by the creator. `source`
 * names what gave it, once: `order:<id>`, or `access:<id>:<when>`.
 */
export const BookingPackage = defineEntity({
  name: 'BookingPackage',
  tableName: 'booking_package',
  ...tenantScoped,
  uniques: [{ properties: ['tenantId', 'source', 'productId'] }],
  properties: {
    id: id(),
    ...tenantProperties,
    userId: p.uuid().index(),
    source: p.string().length(80),
    /** The product, by id only. */
    productId: p.uuid(),
    title: p.string().length(200),
    type: () => p.manyToOne(BookingType),
    total: p.integer(),
    /** When it stopped counting, e.g. its order was refunded. */
    revokedAt: p.datetime().nullable(),
    createdAt: p.datetime(),
  },
});

/** One meeting. It keeps its type's terms as they were when it was booked. */
export const Booking = defineEntity({
  name: 'Booking',
  tableName: 'booking',
  ...tenantScoped,
  uniques: [{ properties: ['tenantId', 'tokenHash'] }],
  indexes: [
    { properties: ['tenantId', 'status', 'startsAt'] },
    { properties: ['tenantId', 'orderId'] },
  ],
  // The database itself refuses two meetings at one time, breaks included, whatever the code does (ADR 0058, D2).
  checks: [
    {
      name: 'booking_one_at_a_time',
      expression: `exclude using gist (tenant_id with =, tstzrange(starts_at, busy_until) with &&) where (status in ('held', 'confirmed'))`,
    },
  ],
  properties: {
    id: id(),
    ...tenantProperties,
    type: () => p.manyToOne(BookingType),
    typeName: p.string().length(MEETING_NAME_MAX),
    minutes: p.integer(),
    /** Minor units; 0 is free. What was paid is the order's. */
    priceAmount: p.integer(),
    priceCurrency: p.string().length(3),
    bufferMinutes: p.integer(),
    cancelHours: p.integer(),
    place: p.string().length(16),
    placeDetails: p.string().length(LINK_MAX),
    question: p.string().length(QUESTION_MAX),
    startsAt: p.datetime(),
    endsAt: p.datetime(),
    /** The end with the break: nothing else starts before. */
    busyUntil: p.datetime(),
    /** `held` while it waits for the payment or the click in the email, `confirmed`, `canceled`, or `expired`. */
    status: p.string().length(16),
    /** What a held time waits for: `payment` or `email`. */
    awaits: p.string().length(8).nullable(),
    heldUntil: p.datetime().nullable(),
    /** The SHA-256 of the secret in the payment's or the email's address; only for a time held first. */
    tokenHash: p.string().length(64).nullable(),
    /** The client's account; null before they have one, and once it is deleted. */
    userId: p.uuid().nullable().index(),
    clientName: p.string().length(CLIENT_NAME_MAX),
    clientEmail: p.string().length(CLIENT_EMAIL_MAX),
    /** The clock the client chose the time by; emails show it. */
    clientTimeZone: p.string().length(64),
    /** What the list searches: the client and the meeting. */
    searchKey: p.string().length(500),
    /** Deleted 30 days after the meeting (D9). */
    answer: p.string().length(ANSWER_MAX),
    /** The order that pays for it (payments module, by id). */
    orderId: p.uuid().nullable(),
    package: () => p.manyToOne(BookingPackage).nullable().deleteRule('set null'),
    /** It counts as one of the package's meetings; false once it was given back. */
    packageUsed: p.boolean(),
    /** Counts the changes, as calendars tell a newer invitation from an older one. */
    sequence: p.integer(),
    movedAt: p.datetime().nullable(),
    canceledAt: p.datetime().nullable(),
    canceledBy: p.string().length(16).nullable(),
    cancelReason: p.string().length(CANCEL_REASON_MAX),
    /** The cancellation gives the order's money back: the app refunds it. */
    refundDue: p.boolean(),
    createdAt: p.datetime(),
  },
});

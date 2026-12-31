import { z } from 'zod';
import {
  APPLIES_TO,
  COUPON_CODE,
  COUPON_STATUSES,
  CURRENCIES,
  DISCOUNT_KINDS,
  EMAILS_MAX,
  ITEMS_MAX,
  ITEM_KINDS,
  OFFERS_MAX,
  PERCENT_MAX,
  PER_PERSON_MAX,
  normalizeCode,
} from './rules';

/** The largest amount in minor units: the integer column's ceiling (as payments, ADR 0032). */
export const AMOUNT_MAX = 2_147_483_647;
/** The most total uses a coupon can be limited to. */
export const USES_MAX = 1_000_000;

const ITEM = z.object({ kind: z.enum(ITEM_KINDS), refId: z.uuid() });

const EMAIL = z.string().trim().toLowerCase().pipe(z.email().max(254));

/**
 * The form "Nowy kupon" (mockup Coupons, D2, D4): checked here and in the dialog. The code is taken in capitals; the
 * emails lowercased and once each (an empty list is everyone). Dates are moments: the screen turns its days into them
 * in the platform's time zone.
 */
export const COUPON_SCHEMA = z
  .object({
    code: z.string().max(40).transform(normalizeCode).pipe(z.string().regex(COUPON_CODE)),
    kind: z.enum(DISCOUNT_KINDS),
    value: z.number().int().min(1).max(AMOUNT_MAX),
    currency: z.enum(CURRENCIES).nullable().default(null),
    appliesTo: z.enum(APPLIES_TO),
    items: z.array(ITEM).max(ITEMS_MAX).default([]),
    emails: z
      .array(EMAIL)
      .max(EMAILS_MAX)
      .nullable()
      .default(null)
      .transform((emails) => (emails && emails.length > 0 ? [...new Set(emails)] : null)),
    // Dates, or ISO strings from a form.
    startsAt: z.coerce.date(),
    endsAt: z.coerce.date().nullable().default(null),
    usesMax: z.number().int().min(1).max(USES_MAX).nullable().default(null),
    perPerson: z.number().int().min(1).max(PER_PERSON_MAX).default(1),
    minimumAmount: z.number().int().min(1).max(AMOUNT_MAX).nullable().default(null),
  })
  .superRefine((coupon, context) => {
    const issue = (path: string, message: string) =>
      context.addIssue({ code: 'custom', path: [path], message });
    if (coupon.kind === 'percent' && coupon.value > PERCENT_MAX) issue('value', 'percent-max');
    if (coupon.kind === 'amount' && !coupon.currency) issue('currency', 'required');
    if (coupon.minimumAmount !== null && !coupon.currency) issue('currency', 'required');
    if (coupon.endsAt && coupon.endsAt.getTime() <= coupon.startsAt.getTime()) {
      issue('endsAt', 'after-start');
    }
    if (coupon.appliesTo === 'items' && coupon.items.length === 0) issue('items', 'required');
  })
  .transform((coupon) => ({
    ...coupon,
    // Chosen items only count for "chosen items".
    items: coupon.appliesTo === 'items' ? coupon.items : [],
  }));
export type NewCouponInput = z.input<typeof COUPON_SCHEMA>;
export type NewCoupon = z.output<typeof COUPON_SCHEMA>;

export const COUPON_LIST_PAGE_SIZE_MAX = 100;

/**
 * A code for one person, used once (ADR 0053): what it takes off, for what, and until when. The code and its limits are
 * the module's.
 */
export const PERSONAL_COUPON_SCHEMA = z.object({
  userId: z.uuid(),
  kind: z.enum(DISCOUNT_KINDS),
  value: z.number().int(),
  currency: z.enum(CURRENCIES).nullable().default(null),
  appliesTo: z.enum(APPLIES_TO),
  items: z.array(ITEM).default([]),
  endsAt: z.date(),
});
export type PersonalCouponInput = z.input<typeof PERSONAL_COUPON_SCHEMA>;

/** The Coupons list's tabs (Wszystkie · Aktywne · Zaplanowane · Wygasłe), search and pages. */
export const COUPON_LIST_SCHEMA = z.object({
  status: z.enum(COUPON_STATUSES).optional(),
  query: z.string().trim().max(40).optional(),
  /** Codes given to single people (ADR 0053) instead of the creator's own. */
  personal: z.boolean().default(false),
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(COUPON_LIST_PAGE_SIZE_MAX).default(20),
});
export type CouponListOptions = z.input<typeof COUPON_LIST_SCHEMA>;

/** A course or product that offers are set on. */
export const MAIN_ITEM_SCHEMA = ITEM;

/** An offer as the editor sets it (D5): another item at a lower price, with an optional line under its title. */
export const OFFER_SCHEMA = z.object({
  kind: z.enum(ITEM_KINDS),
  refId: z.uuid(),
  amount: z.number().int().min(1).max(AMOUNT_MAX),
  currency: z.enum(CURRENCIES),
  description: z
    .string()
    .trim()
    .max(200)
    .nullish()
    .transform((text) => (text ? text : null)),
});
export const OFFERS_SCHEMA = z.array(OFFER_SCHEMA).max(OFFERS_MAX);
export type OfferInput = z.input<typeof OFFER_SCHEMA>;

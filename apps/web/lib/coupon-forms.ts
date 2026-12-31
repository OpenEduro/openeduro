// Browser-safe: the Coupons screen imports this file, so it takes only types from the coupons module and the rules from
// `@openeduro/coupons/rules`. The module checks everything again (COUPON_SCHEMA).
import type { CouponErrorCode, NewCouponInput } from '@openeduro/coupons';
import {
  COUPON_CODE,
  CURRENCIES,
  EMAILS_MAX,
  PERCENT_MAX,
  PER_PERSON_MAX,
  normalizeCode,
  type AppliesTo,
  type CouponStatus,
  type Currency,
  type DiscountKind,
  type ItemKind,
} from '@openeduro/coupons/rules';
import { z } from 'zod';
import { endOfDay, previousDay } from './calendar';
import { errorNamed, searchTerm } from './course-forms';
import { formatMoney, parseMoney } from './price-forms';

// "Nowy kupon" of mockup Coupons (PLAN 3, ADR 0034): what the creator types, the errors each field shows, and what the
// coupons module is given. Messages live under `web.coupons`; refusals of the module under `coupons.errors`.

/** The most an amount may be, in minor units (the module's AMOUNT_MAX), and the most total uses (USES_MAX). */
const AMOUNT_MAX = 2_147_483_647;
const USES_MAX = 1_000_000;

export const COUPON_AUDIENCES = ['everyone', 'emails'] as const;
export type CouponAudience = (typeof COUPON_AUDIENCES)[number];

export interface CouponItem {
  kind: ItemKind;
  refId: string;
}

export interface CouponValues {
  code: string;
  kind: DiscountKind;
  /** Whole percent, or an amount as typed (`50`, `49,99`). */
  value: string;
  currency: Currency;
  appliesTo: AppliesTo;
  /** The chosen courses and products ("Wybrane kursy i produkty"). */
  items: CouponItem[];
  audience: CouponAudience;
  /** "Tylko wybrane osoby": emails split by commas, spaces or lines. */
  emails: string;
  /** Days (`YYYY-MM-DD`) in the platform's time zone; an empty end is no end. */
  startsAt: string;
  endsAt: string;
  /** "Limit użyć (łącznie)": empty is none. */
  usesMax: string;
  perPerson: string;
  /** "Minimalna wartość koszyka": empty is none. */
  minimumAmount: string;
}

export type CouponField =
  | 'code'
  | 'value'
  | 'items'
  | 'emails'
  | 'startsAt'
  | 'endsAt'
  | 'usesMax'
  | 'perPerson'
  | 'minimumAmount';

export type CouponFormErrorKey =
  | 'required'
  | 'code'
  | 'number'
  | 'integer'
  | 'price'
  | 'valueMin'
  | 'valueMax'
  | 'percentMax'
  | 'percentInteger'
  | 'itemsRequired'
  | 'email'
  | 'emailsMax'
  | 'startRequired'
  | 'afterStart';

/** A field's error: the screen's own message, or the coupons module's refusal (`coupons.errors.<code>`). */
export type CouponFieldError =
  | { key: CouponFormErrorKey; values?: Record<string, string | number> }
  | { key: 'coupon'; code: CouponErrorCode };
export type CouponFieldErrors = Partial<Record<CouponField, CouponFieldError>>;

/** The empty form: a percent off everything for everyone, from `today`, once per person. */
export function newCouponValues(today: string, currency: string): CouponValues {
  return {
    code: '',
    kind: 'percent',
    value: '',
    currency: CURRENCIES.find((code) => code === currency) ?? 'PLN',
    appliesTo: 'all',
    items: [],
    audience: 'everyone',
    emails: '',
    startsAt: today,
    endsAt: '',
    usesMax: '',
    perPerson: '1',
    minimumAmount: '',
  };
}

const EMAIL = z.email().max(254);

/** The emails of "Tylko wybrane osoby": lowercased, once each, in the order typed. */
export function emailList(text: string): string[] {
  const emails = text
    .split(/[\s,;]+/)
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);
  return [...new Set(emails)];
}

/** A whole number between `min` and `max` as typed, or its error. */
function countError(text: string, min: number, max: number): CouponFieldError | undefined {
  if (!/^\d+$/.test(text)) return { key: /^\d+[.,]\d*$/.test(text) ? 'integer' : 'number' };
  const count = Number(text);
  if (count < min) return { key: 'valueMin', values: { min } };
  if (count > max) return { key: 'valueMax', values: { max } };
  return undefined;
}

/** An amount above 0 as typed, or its error. */
function moneyError(text: string): CouponFieldError | undefined {
  const amount = parseMoney(text);
  if (amount === null || amount > AMOUNT_MAX) return { key: 'price' };
  if (amount === 0) return { key: 'valueMin' };
  return undefined;
}

function valueError(values: CouponValues): CouponFieldError | undefined {
  const text = values.value.trim();
  if (text === '') return { key: 'required' };
  if (values.kind === 'amount') return moneyError(text);
  if (/^\d+[.,]\d+$/.test(text)) return { key: 'percentInteger' };
  if (!/^\d+$/.test(text)) return { key: 'number' };
  const percent = Number(text);
  if (percent < 1) return { key: 'valueMin' };
  if (percent > PERCENT_MAX) return { key: 'percentMax' };
  return undefined;
}

function emailsError(values: CouponValues): CouponFieldError | undefined {
  if (values.audience !== 'emails') return undefined;
  const emails = emailList(values.emails);
  if (emails.length === 0) return { key: 'required' };
  const wrong = emails.find((email) => !EMAIL.safeParse(email).success);
  if (wrong) return { key: 'email', values: { email: wrong } };
  if (emails.length > EMAILS_MAX) return { key: 'emailsMax', values: { max: EMAILS_MAX } };
  return undefined;
}

/** The dialog's errors, field by field, as COUPON_SCHEMA would refuse them. */
export function couponErrors(values: CouponValues): CouponFieldErrors {
  const errors: CouponFieldErrors = {};
  const code = normalizeCode(values.code);
  if (code === '') errors.code = { key: 'required' };
  else if (!COUPON_CODE.test(code)) errors.code = { key: 'code' };
  const value = valueError(values);
  if (value) errors.value = value;
  if (values.appliesTo === 'items' && values.items.length === 0) {
    errors.items = { key: 'itemsRequired' };
  }
  const emails = emailsError(values);
  if (emails) errors.emails = emails;
  if (values.startsAt === '') errors.startsAt = { key: 'startRequired' };
  else if (values.endsAt !== '' && values.endsAt < values.startsAt) {
    errors.endsAt = { key: 'afterStart' };
  }
  const usesMax = values.usesMax.trim();
  if (usesMax !== '') {
    const error = countError(usesMax, 1, USES_MAX);
    if (error) errors.usesMax = error;
  }
  const perPerson = values.perPerson.trim();
  if (perPerson === '') errors.perPerson = { key: 'required' };
  else {
    const error = countError(perPerson, 1, PER_PERSON_MAX);
    if (error) errors.perPerson = error;
  }
  const minimum = values.minimumAmount.trim();
  if (minimum !== '') {
    const error = moneyError(minimum);
    if (error) errors.minimumAmount = error;
  }
  return errors;
}

/** The first moment of `day` in `timeZone`. */
const startOfDay = (day: string, timeZone: string) =>
  new Date(endOfDay(previousDay(day), timeZone).getTime() + 1);

/** What `createCouponForPlatform` gets; the coupon runs over whole days of the platform. */
export function couponPayload(values: CouponValues, timeZone: string): NewCouponInput {
  const minimum = values.minimumAmount.trim();
  const minimumAmount = minimum === '' ? null : parseMoney(minimum);
  const usesMax = values.usesMax.trim();
  return {
    code: normalizeCode(values.code),
    kind: values.kind,
    value:
      values.kind === 'amount'
        ? (parseMoney(values.value.trim()) ?? 0)
        : Number(values.value.trim()),
    currency: values.kind === 'amount' || minimumAmount !== null ? values.currency : null,
    appliesTo: values.appliesTo,
    items: values.appliesTo === 'items' ? values.items : [],
    emails: values.audience === 'emails' ? emailList(values.emails) : null,
    startsAt: startOfDay(values.startsAt, timeZone),
    endsAt: values.endsAt === '' ? null : endOfDay(values.endsAt, timeZone),
    usesMax: usesMax === '' ? null : Number(usesMax),
    perPerson: Number(values.perPerson.trim()),
    minimumAmount,
  };
}

/** A 100% coupon anyone may use, without a total limit: the dialog warns before it is saved. */
export function fullDiscountWithoutLimit(values: CouponValues): boolean {
  return (
    values.kind === 'percent' &&
    Number(values.value.trim()) === PERCENT_MAX &&
    values.usesMax.trim() === '' &&
    values.audience === 'everyone'
  );
}

export type CouponNotice = 'notFound' | 'unexpected';
export type CouponFailure =
  { kind: 'fields'; fields: CouponFieldErrors } | { kind: 'notice'; notice: CouponNotice };

/** Turns what a coupons action caught into its view: a taken code or an unknown item at its field. */
export function couponFailure(error: unknown): CouponFailure {
  const code = errorNamed(error, 'CouponError')?.code;
  if (code === 'code-taken') return { kind: 'fields', fields: { code: { key: 'coupon', code } } };
  if (code === 'unknown-item') {
    return { kind: 'fields', fields: { items: { key: 'coupon', code } } };
  }
  if (code === 'not-found') return { kind: 'notice', notice: 'notFound' };
  return { kind: 'notice', notice: 'unexpected' };
}

/** "Rabat" of a row: `−20%` or `−50,00 zł`. */
export function discountLabel(
  coupon: { kind: DiscountKind; value: number; currency: string | null },
  locale: string,
): string {
  return coupon.kind === 'percent'
    ? `−${coupon.value}%`
    : `−${formatMoney(coupon.value, coupon.currency ?? 'PLN', locale)}`;
}

// ---- The list ---------------------------------------------------------------------------------------------------

export const COUPON_LIST_PAGE_SIZE = 10;
/**
 * The tabs of mockup Coupons, in its order: Wszystkie · Aktywne · Zaplanowane · Wygasłe. "Z lejków" holds the codes
 * funnels gave to single people (ADR 0053), which the others leave out.
 */
export const COUPON_LIST_TABS = ['all', 'active', 'scheduled', 'expired', 'personal'] as const;
export type CouponListTab = (typeof COUPON_LIST_TABS)[number];

export interface CouponListState {
  status: CouponListTab;
  query: string;
  page: number;
}

const single = (value: string | string[] | undefined) => (typeof value === 'string' ? value : '');

/** The tab, the search and the page from the address; anything else is the first page of all coupons. */
export function couponListParams(
  params: Record<string, string | string[] | undefined>,
): CouponListState {
  const status = COUPON_LIST_TABS.find((tab) => tab === single(params.status)) ?? 'all';
  const page = Number.parseInt(single(params.page), 10);
  return {
    status,
    // Codes are at most 20 characters; the module takes 40 at most.
    query: searchTerm(single(params.q)).slice(0, 40).trim(),
    page: Number.isSafeInteger(page) && page > 1 ? page : 1,
  };
}

export function couponListHref(state: CouponListState): string {
  const params = new URLSearchParams();
  if (state.status !== 'all') params.set('status', state.status);
  if (state.query) params.set('q', state.query);
  if (state.page > 1) params.set('page', String(state.page));
  const search = params.toString();
  return search ? `/admin/coupons?${search}` : '/admin/coupons';
}

export type { CouponStatus };

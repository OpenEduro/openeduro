import { describe, expect, it } from 'vitest';
import {
  couponErrors,
  couponFailure,
  couponListHref,
  couponListParams,
  couponPayload,
  discountLabel,
  emailList,
  fullDiscountWithoutLimit,
  newCouponValues,
  type CouponValues,
} from './coupon-forms';

const COURSE = { kind: 'course' as const, refId: '0b8a5c1e-7a52-4c55-9d1e-6a3f6b1c2d3e' };

const values = (change: Partial<CouponValues> = {}): CouponValues => ({
  ...newCouponValues('2026-12-14', 'PLN'),
  code: 'WIOSNA20',
  value: '20',
  ...change,
});

const coupon = (code: string) => Object.assign(new Error(code), { name: 'CouponError', code });

describe('newCouponValues (mockup Coupons, "Nowy kupon")', () => {
  it('starts as a percent coupon for everything and everyone, from today, once per person', () => {
    expect(newCouponValues('2026-12-14', 'EUR')).toEqual({
      code: '',
      kind: 'percent',
      value: '',
      currency: 'EUR',
      appliesTo: 'all',
      items: [],
      audience: 'everyone',
      emails: '',
      startsAt: '2026-12-14',
      endsAt: '',
      usesMax: '',
      perPerson: '1',
      minimumAmount: '',
    });
    // A currency coupons do not have falls back to złoty.
    expect(newCouponValues('2026-12-14', 'USD').currency).toBe('PLN');
  });
});

describe('couponErrors', () => {
  it('accepts a filled form', () => {
    expect(couponErrors(values())).toEqual({});
    expect(
      couponErrors(
        values({
          kind: 'amount',
          value: '49,99',
          appliesTo: 'items',
          items: [COURSE],
          audience: 'emails',
          emails: 'marta@example.com, ola@example.com',
          endsAt: '2026-12-14',
          usesMax: '1',
          perPerson: '10',
          minimumAmount: '100',
        }),
      ),
    ).toEqual({});
  });

  it('names the required fields', () => {
    expect(couponErrors(values({ code: ' ', value: '', startsAt: '', perPerson: '' }))).toEqual({
      code: { key: 'required' },
      value: { key: 'required' },
      startsAt: { key: 'startRequired' },
      perPerson: { key: 'required' },
    });
  });

  it('checks the code: 3–20 capitals, digits, _ and -', () => {
    expect(couponErrors(values({ code: 'AB' })).code).toEqual({ key: 'code' });
    expect(couponErrors(values({ code: 'ZIMA 20' })).code).toEqual({ key: 'code' });
    expect(couponErrors(values({ code: 'A'.repeat(21) })).code).toEqual({ key: 'code' });
    // Typed in small letters, it is taken in capitals.
    expect(couponErrors(values({ code: 'wiosna_20-x' })).code).toBeUndefined();
  });

  it('checks a percent: a whole number from 1 to 100', () => {
    expect(couponErrors(values({ value: '101' })).value).toEqual({ key: 'percentMax' });
    expect(couponErrors(values({ value: '12,5' })).value).toEqual({ key: 'percentInteger' });
    expect(couponErrors(values({ value: '0' })).value).toEqual({ key: 'valueMin' });
    expect(couponErrors(values({ value: 'dużo' })).value).toEqual({ key: 'number' });
    expect(couponErrors(values({ value: '100' })).value).toBeUndefined();
  });

  it('checks an amount: more than 0, in złoty and grosze', () => {
    const amount = (value: string) => couponErrors(values({ kind: 'amount', value })).value;
    expect(amount('0')).toEqual({ key: 'valueMin' });
    expect(amount('0,001')).toEqual({ key: 'price' });
    expect(amount('dużo')).toEqual({ key: 'price' });
    expect(amount('50')).toBeUndefined();
  });

  it('needs the chosen items for "Wybrane kursy i produkty"', () => {
    expect(couponErrors(values({ appliesTo: 'items' })).items).toEqual({ key: 'itemsRequired' });
  });

  it('needs valid emails, at most 100, for "Tylko wybrane osoby"', () => {
    expect(couponErrors(values({ audience: 'emails' })).emails).toEqual({ key: 'required' });
    expect(
      couponErrors(values({ audience: 'emails', emails: 'marta@, ola@example.com' })).emails,
    ).toEqual({
      key: 'email',
      values: { email: 'marta@' },
    });
    const many = Array.from({ length: 101 }, (_, index) => `k${index}@example.com`).join('\n');
    expect(couponErrors(values({ audience: 'emails', emails: many })).emails).toEqual({
      key: 'emailsMax',
      values: { max: 100 },
    });
    // The list is only read for chosen people.
    expect(couponErrors(values({ emails: 'marta@' })).emails).toBeUndefined();
  });

  it('checks the dates, the limits and the minimum', () => {
    expect(couponErrors(values({ endsAt: '2026-12-13' })).endsAt).toEqual({ key: 'afterStart' });
    expect(couponErrors(values({ usesMax: '0' })).usesMax).toEqual({
      key: 'valueMin',
      values: { min: 1 },
    });
    expect(couponErrors(values({ usesMax: '1,5' })).usesMax).toEqual({ key: 'integer' });
    expect(couponErrors(values({ perPerson: '11' })).perPerson).toEqual({
      key: 'valueMax',
      values: { max: 10 },
    });
    expect(couponErrors(values({ minimumAmount: 'x' })).minimumAmount).toEqual({ key: 'price' });
    expect(couponErrors(values({ minimumAmount: '0' })).minimumAmount).toEqual({ key: 'valueMin' });
  });
});

describe('emailList', () => {
  it('reads emails split by commas, spaces or lines, lowercased, once each', () => {
    expect(emailList(' Marta@Example.com,ola@example.com\n\nmarta@example.com ; ')).toEqual([
      'marta@example.com',
      'ola@example.com',
    ]);
    expect(emailList('')).toEqual([]);
  });
});

describe('couponPayload', () => {
  it('builds what the coupons module takes: minor units, moments of the platform’s days', () => {
    expect(
      couponPayload(
        values({
          code: ' wiosna20 ',
          kind: 'amount',
          value: '49,99',
          appliesTo: 'items',
          items: [COURSE],
          audience: 'emails',
          emails: 'Marta@example.com',
          endsAt: '2026-12-31',
          usesMax: '100',
          perPerson: '2',
          minimumAmount: '200',
        }),
        'Europe/Warsaw',
      ),
    ).toEqual({
      code: 'WIOSNA20',
      kind: 'amount',
      value: 4999,
      currency: 'PLN',
      appliesTo: 'items',
      items: [COURSE],
      emails: ['marta@example.com'],
      startsAt: new Date('2026-12-13T23:00:00.000Z'),
      endsAt: new Date('2026-12-31T22:59:59.999Z'),
      usesMax: 100,
      perPerson: 2,
      minimumAmount: 20000,
    });
  });

  it('leaves out what is not set: a percent coupon for everyone needs no currency', () => {
    expect(
      couponPayload(values({ items: [COURSE], emails: 'x@example.com' }), 'Europe/Warsaw'),
    ).toEqual({
      code: 'WIOSNA20',
      kind: 'percent',
      value: 20,
      currency: null,
      appliesTo: 'all',
      items: [],
      emails: null,
      startsAt: new Date('2026-12-13T23:00:00.000Z'),
      endsAt: null,
      usesMax: null,
      perPerson: 1,
      minimumAmount: null,
    });
    // A minimum is in the coupon's currency.
    expect(couponPayload(values({ minimumAmount: '50' }), 'UTC').currency).toBe('PLN');
  });
});

describe('fullDiscountWithoutLimit', () => {
  it('warns of a 100% coupon anyone may use without a total limit', () => {
    expect(fullDiscountWithoutLimit(values({ value: '100' }))).toBe(true);
    expect(fullDiscountWithoutLimit(values({ value: '100', usesMax: '5' }))).toBe(false);
    expect(
      fullDiscountWithoutLimit(values({ value: '100', audience: 'emails', emails: 'a@b.pl' })),
    ).toBe(false);
    expect(fullDiscountWithoutLimit(values({ value: '99' }))).toBe(false);
    expect(fullDiscountWithoutLimit(values({ kind: 'amount', value: '100' }))).toBe(false);
  });
});

describe('couponFailure', () => {
  it('shows a taken code and an unknown item at their fields', () => {
    expect(couponFailure(coupon('code-taken'))).toEqual({
      kind: 'fields',
      fields: { code: { key: 'coupon', code: 'code-taken' } },
    });
    expect(couponFailure(coupon('unknown-item'))).toEqual({
      kind: 'fields',
      fields: { items: { key: 'coupon', code: 'unknown-item' } },
    });
  });

  it('is a notice otherwise', () => {
    expect(couponFailure(coupon('not-found'))).toEqual({ kind: 'notice', notice: 'notFound' });
    expect(couponFailure(new Error('boom'))).toEqual({ kind: 'notice', notice: 'unexpected' });
  });
});

describe('discountLabel', () => {
  it('reads a percent or an amount off', () => {
    expect(discountLabel({ kind: 'percent', value: 20, currency: null }, 'pl')).toBe('−20%');
    expect(
      discountLabel({ kind: 'amount', value: 5000, currency: 'PLN' }, 'pl').replace(/\s/g, ' '),
    ).toBe('−50,00 zł');
  });
});

describe('couponListParams and couponListHref', () => {
  it('reads the tab, the search and the page from the address, and writes them back', () => {
    const state = couponListParams({ status: 'active', q: ' wio ', page: '2' });
    expect(state).toEqual({ status: 'active', query: 'wio', page: 2 });
    expect(couponListHref(state)).toBe('/admin/coupons?status=active&q=wio&page=2');
    expect(couponListParams({ status: 'personal' }).status).toBe('personal');
    expect(couponListParams({ status: 'other', page: '-1' })).toEqual({
      status: 'all',
      query: '',
      page: 1,
    });
    expect(couponListHref({ status: 'all', query: '', page: 1 })).toBe('/admin/coupons');
  });
});

import { describe, expect, it } from 'vitest';
import {
  offerErrors,
  offerFailure,
  offerRows,
  offersPayload,
  type OfferCandidate,
  type OfferRowValues,
} from './offer-forms';

const EBOOK = 'b1d4c2a0-1111-4c55-9d1e-6a3f6b1c2d3e';
const COURSE = 'c2e5d3b1-2222-4c55-9d1e-6a3f6b1c2d3e';
const candidates: OfferCandidate[] = [
  { kind: 'product', id: EBOOK, title: 'Ebook', price: 5900, currency: 'PLN' },
  { kind: 'course', id: COURSE, title: 'Kurs', price: 49700, currency: 'PLN' },
];

const row = (change: Partial<OfferRowValues> = {}): OfferRowValues => ({
  item: `product:${EBOOK}`,
  amount: '29',
  description: '',
  ...change,
});

describe('offerErrors (editor "Oferty w koszyku", ADR 0034 D5)', () => {
  it('accepts two other items offered below their price', () => {
    expect(
      offerErrors([row(), row({ item: `course:${COURSE}`, amount: '400,50' })], candidates),
    ).toEqual([{}, {}]);
  });

  it('names what is missing or wrong in each row', () => {
    expect(offerErrors([row({ item: '', amount: '' })], candidates)).toEqual([
      { item: { key: 'required' }, amount: { key: 'required' } },
    ]);
    expect(offerErrors([row({ amount: 'tanio' })], candidates)).toEqual([
      { amount: { key: 'price' } },
    ]);
    expect(offerErrors([row({ amount: '0' })], candidates)).toEqual([
      { amount: { key: 'valueMin' } },
    ]);
    expect(offerErrors([row({ description: 'x'.repeat(201) })], candidates)).toEqual([
      { description: { key: 'maxLength', values: { max: 200 } } },
    ]);
  });

  it('needs an offer cheaper than the item’s price, and each item once', () => {
    expect(offerErrors([row({ amount: '59' })], candidates)).toEqual([
      { amount: { key: 'notCheaper' } },
    ]);
    expect(offerErrors([row(), row()], candidates)).toEqual([{}, { item: { key: 'duplicate' } }]);
  });
});

describe('offersPayload and offerRows', () => {
  it('builds what saveOffers takes, and reads saved offers back into rows', () => {
    expect(
      offersPayload([
        row({ description: '  Ćwiczenia do kursu ' }),
        row({ item: `course:${COURSE}` }),
      ]),
    ).toEqual([
      { kind: 'product', id: EBOOK, amount: 2900, description: 'Ćwiczenia do kursu' },
      { kind: 'course', id: COURSE, amount: 2900, description: null },
    ]);
    expect(
      offerRows([
        { kind: 'product', id: EBOOK, amount: 2950, description: null },
        { kind: 'course', id: COURSE, amount: 30000, description: 'Pakiet' },
      ]),
    ).toEqual([
      { item: `product:${EBOOK}`, amount: '29.50', description: '' },
      { item: `course:${COURSE}`, amount: '300', description: 'Pakiet' },
    ]);
  });
});

describe('offerFailure', () => {
  it('shows the coupons module’s refusal of an offer as a notice of its own', () => {
    const refusal = Object.assign(new Error('x'), { name: 'CouponError', code: 'invalid-offer' });
    expect(offerFailure(refusal)).toBe('invalid-offer');
    expect(offerFailure(new Error('boom'))).toBe('unexpected');
  });
});

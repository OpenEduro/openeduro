import { describe, expect, it } from 'vitest';
import {
  coursePriceErrors,
  coursePricePayload,
  coursePriceValues,
  formatMoney,
  parseMoney,
} from './price-forms';

const sold = { price: '497', currency: 'PLN', compareAt: '', installments: '' } as const;

describe('parseMoney', () => {
  it('reads an amount as the creator types it, in minor units', () => {
    expect(parseMoney('497')).toBe(49_700);
    expect(parseMoney(' 497,5 ')).toBe(49_750);
    expect(parseMoney('1 497.05')).toBe(149_705);
    expect(parseMoney('0')).toBe(0);
  });

  it('refuses anything else', () => {
    for (const text of ['', 'abc', '4,999', '-5', '1e3', '497,', ',5']) {
      expect(parseMoney(text)).toBeNull();
    }
  });
});

describe('coursePriceValues', () => {
  it('shows a saved price, or an empty one for a course not sold', () => {
    expect(
      coursePriceValues({ amount: 49_750, currency: 'EUR', compareAt: 69_700, installments: 3 }),
    ).toEqual({ price: '497.50', currency: 'EUR', compareAt: '697', installments: '3' });
    expect(coursePriceValues(null, 'EUR')).toEqual({
      price: '',
      currency: 'EUR',
      compareAt: '',
      installments: '',
    });
  });
});

describe('coursePriceErrors (mockup CourseSettings, "Cena")', () => {
  it('accepts a price, an empty one or 0 (not sold), and the optional fields left empty', () => {
    expect(coursePriceErrors(sold)).toEqual({});
    expect(coursePriceErrors({ ...sold, price: '' })).toEqual({});
    // Not sold: the other fields are not checked.
    expect(coursePriceErrors({ ...sold, price: '0', compareAt: 'x', installments: '99' })).toEqual(
      {},
    );
  });

  it('names what is wrong with each field', () => {
    expect(coursePriceErrors({ ...sold, price: 'dużo' })).toEqual({ price: { key: 'price' } });
    expect(coursePriceErrors({ ...sold, price: '1,99' })).toEqual({
      price: { key: 'priceMin', values: { min: 2 } },
    });
    expect(coursePriceErrors({ ...sold, currency: 'EUR', price: '0,49' })).toEqual({
      price: { key: 'priceMin', values: { min: 0.5 } },
    });
    expect(coursePriceErrors({ ...sold, price: '1000000,01' })).toEqual({
      price: { key: 'valueMax', values: { max: 1_000_000 } },
    });
    expect(coursePriceErrors({ ...sold, compareAt: '497' })).toEqual({
      compareAt: { key: 'compareAtLow' },
    });
    expect(coursePriceErrors({ ...sold, compareAt: 'x' })).toEqual({
      compareAt: { key: 'price' },
    });
    expect(coursePriceErrors({ ...sold, installments: '1' })).toEqual({
      installments: { key: 'valueMin', values: { min: 2 } },
    });
    expect(coursePriceErrors({ ...sold, installments: '13' })).toEqual({
      installments: { key: 'valueMax', values: { max: 12 } },
    });
    expect(coursePriceErrors({ ...sold, installments: '2,5' })).toEqual({
      installments: { key: 'integer' },
    });
    expect(coursePriceErrors({ ...sold, price: '3', installments: '2' })).toEqual({
      installments: { key: 'installmentTooSmall', values: { min: 2 } },
    });
  });
});

describe('coursePricePayload', () => {
  it('builds what setCoursePrice takes', () => {
    expect(
      coursePricePayload({ price: '497', currency: 'PLN', compareAt: '697', installments: '3' }),
    ).toEqual({
      sale: 'on',
      amount: 49_700,
      currency: 'PLN',
      compareAt: 69_700,
      installments: 3,
    });
    expect(coursePricePayload(sold)).toEqual({
      sale: 'on',
      amount: 49_700,
      currency: 'PLN',
      compareAt: null,
      installments: null,
    });
    expect(coursePricePayload({ ...sold, price: '0' })).toEqual({ sale: 'off' });
    expect(coursePricePayload({ ...sold, price: ' ' })).toEqual({ sale: 'off' });
  });
});

describe('formatMoney', () => {
  it('shows an amount in minor units in the reader’s language', () => {
    // Intl separates the currency with a no-break space.
    expect(formatMoney(49_700, 'PLN', 'pl').replace(/\s/g, ' ')).toBe('497,00 zł');
    expect(formatMoney(16_567, 'EUR', 'en')).toBe('€165.67');
  });
});

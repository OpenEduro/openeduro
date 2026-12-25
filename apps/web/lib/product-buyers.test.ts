import { ProductError } from '@openeduro/products';
import { describe, expect, it } from 'vitest';
import {
  buyerFailure,
  buyersCsv,
  canRevoke,
  grantErrors,
  matchingBuyers,
  type BuyerView,
} from './product-buyers';

// ADR 0035, mockup ProductBuyers: who has the product, by hand or bought, and what the screen does with them.
const ANNA: BuyerView = {
  accessId: 'a1',
  userId: 'u1',
  name: 'Anna Łęcka',
  email: 'anna@example.com',
  source: 'purchase',
  grantedAt: '2026-12-01T10:00:00.000Z',
  accessUntil: null,
  payment: { amount: 4900, currency: 'PLN', orderId: 'o1', givesAccess: true },
};
const BOGDAN: BuyerView = {
  ...ANNA,
  accessId: 'a2',
  userId: 'u2',
  name: 'Bogdan',
  email: 'bogdan@firma.pl',
  source: 'manual',
  payment: null,
};

describe('matchingBuyers', () => {
  it('finds buyers by name or email, without case or Polish letters', () => {
    expect(matchingBuyers([ANNA, BOGDAN], '')).toEqual([ANNA, BOGDAN]);
    expect(matchingBuyers([ANNA, BOGDAN], 'lecka')).toEqual([ANNA]);
    expect(matchingBuyers([ANNA, BOGDAN], ' FIRMA ')).toEqual([BOGDAN]);
    expect(matchingBuyers([ANNA, BOGDAN], 'nikt')).toEqual([]);
  });
});

describe('canRevoke', () => {
  it('takes back access given by hand or for free, never a purchase (that ends with its refund)', () => {
    expect(canRevoke({ source: 'manual', payment: null })).toBe(true);
    expect(canRevoke({ source: 'free', payment: null })).toBe(true);
    expect(canRevoke({ source: 'purchase', payment: null })).toBe(false);
  });

  it('keeps access given by hand that an order has paid for since', () => {
    expect(canRevoke({ source: 'manual', payment: ANNA.payment })).toBe(false);
    // A refund in part closed what the order opened; the access given since is the creator's.
    const closed = { amount: 4900, currency: 'PLN', orderId: 'o1', givesAccess: false };
    expect(canRevoke({ source: 'manual', payment: closed })).toBe(true);
  });
});

describe('grantErrors', () => {
  it('asks for one plain email', () => {
    expect(grantErrors({ email: '' })).toEqual({ email: 'required' });
    expect(grantErrors({ email: 'anna' })).toEqual({ email: 'email' });
    expect(grantErrors({ email: ' anna@example.com ' })).toEqual({});
  });
});

describe('buyerFailure', () => {
  it('names the refusals of the products module', () => {
    expect(buyerFailure(new ProductError('not-revocable'))).toBe('notRevocable');
    expect(buyerFailure(new ProductError('not-found'))).toBe('notFound');
    expect(buyerFailure(new ProductError('has-access'))).toBe('hasAccess');
    expect(buyerFailure(new Error('x'))).toBe('unexpected');
  });
});

describe('buyersCsv', () => {
  it('writes one line per buyer, payments in major units, days of the platform', () => {
    const csv = buyersCsv(
      [ANNA, { ...BOGDAN, name: '=cmd', accessUntil: '2027-01-31T22:59:59.999Z' }],
      {
        header: ['Imię', 'E-mail', 'Źródło', 'Od', 'Do', 'Kwota', 'Waluta'],
        source: (source) => ({ purchase: 'Zakup', manual: 'Ręcznie', free: 'Za darmo' })[source],
        lifetime: 'bez końca',
      },
      'Europe/Warsaw',
    );
    expect(csv.split('\r\n')).toEqual([
      '﻿Imię,E-mail,Źródło,Od,Do,Kwota,Waluta',
      'Anna Łęcka,anna@example.com,Zakup,2026-12-01,bez końca,49.00,PLN',
      "'=cmd,bogdan@firma.pl,Ręcznie,2026-12-01,2027-01-31,,",
      '',
    ]);
  });
});

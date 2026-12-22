import { describe, expect, it } from 'vitest';
import {
  methodKey,
  newRefundValues,
  orderListHref,
  orderListParams,
  ordersCsv,
  ordersCsvHref,
  refundErrors,
  refundFailure,
  refundPayload,
  type RefundValues,
} from './order-forms';

const payment = (code: string) => Object.assign(new Error(code), { name: 'PaymentError', code });

describe('the orders list address (mockup Orders)', () => {
  it('reads the tab, the search and the page, ignoring what is not valid', () => {
    expect(orderListParams({})).toEqual({ tab: 'all', query: '', page: 1 });
    expect(orderListParams({ tab: 'refunded', q: '  marta ', page: '3' })).toEqual({
      tab: 'refunded',
      query: 'marta',
      page: 3,
    });
    expect(orderListParams({ tab: 'nope', page: '-2', q: ['a', 'b'] })).toEqual({
      tab: 'all',
      query: 'a',
      page: 1,
    });
  });

  it('writes only what differs from the start, for the list and its CSV', () => {
    expect(orderListHref({ tab: 'all', query: '', page: 1 })).toBe('/admin/orders');
    expect(orderListHref({ tab: 'paid', query: 'jan k', page: 2 })).toBe(
      '/admin/orders?tab=paid&q=jan+k&page=2',
    );
    expect(ordersCsvHref({ tab: 'paid', query: 'jan', page: 2 })).toBe(
      '/admin/orders/csv?tab=paid&q=jan',
    );
    expect(ordersCsvHref({ tab: 'all', query: '', page: 1 })).toBe('/admin/orders/csv');
  });
});

describe('methodKey', () => {
  it('names the methods the panel knows, and shows others as they are', () => {
    expect(methodKey('card')).toBe('card');
    expect(methodKey('blik')).toBe('blik');
    expect(methodKey('p24')).toBe('p24');
    expect(methodKey('sepa_debit')).toBe('other');
    expect(methodKey(null)).toBe('none');
  });
});

describe('the refund dialog (mockup OrderDetail)', () => {
  const values = (change: Partial<RefundValues> = {}): RefundValues => ({
    ...newRefundValues(49_700),
    reason: 'requested_by_customer',
    confirm: true,
    ...change,
  });

  it('starts with everything left to refund, no reason, access kept and nothing confirmed', () => {
    expect(newRefundValues(49_700)).toEqual({
      amount: '497',
      reason: '',
      note: '',
      closeAccess: false,
      confirm: false,
    });
    expect(newRefundValues(1_050).amount).toBe('10.50');
  });

  it('checks the amount against what is left', () => {
    expect(refundErrors(values(), 49_700)).toEqual({});
    expect(refundErrors(values({ amount: '' }), 49_700)).toEqual({
      amount: { key: 'amountRequired' },
    });
    expect(refundErrors(values({ amount: 'abc' }), 49_700)).toEqual({
      amount: { key: 'amountFormat' },
    });
    expect(refundErrors(values({ amount: '0' }), 49_700)).toEqual({
      amount: { key: 'amountMin' },
    });
    expect(refundErrors(values({ amount: '497,01' }), 49_700)).toEqual({
      amount: { key: 'amountMax' },
    });
    expect(refundErrors(values({ amount: '120,50' }), 49_700)).toEqual({});
  });

  it('needs a reason, a description of 5–300 characters for "Inny", and the confirmation', () => {
    expect(refundErrors(values({ reason: '', confirm: false }), 49_700)).toEqual({
      reason: { key: 'reasonRequired' },
      confirm: { key: 'confirmRequired' },
    });
    expect(refundErrors(values({ reason: 'other', note: ' abcd ' }), 49_700)).toEqual({
      note: { key: 'noteMin', values: { min: 5 } },
    });
    expect(refundErrors(values({ reason: 'other', note: 'x'.repeat(301) }), 49_700)).toEqual({
      note: { key: 'noteMax', values: { max: 300, length: 301 } },
    });
    expect(refundErrors(values({ reason: 'other', note: 'Błąd w cenie' }), 49_700)).toEqual({});
    // A description without "Inny" is optional.
    expect(refundErrors(values({ note: '' }), 49_700)).toEqual({});
  });

  it('sends minor units, and closes access on a partial refund only when ticked', () => {
    expect(refundPayload(values({ amount: '100', closeAccess: true }), 49_700)).toEqual({
      amount: 10_000,
      reason: 'requested_by_customer',
      note: null,
      closeAccess: true,
    });
    // A refund of everything left closes access anyway; the box is not shown.
    expect(refundPayload(values({ closeAccess: false }), 49_700)).toMatchObject({
      amount: 49_700,
      closeAccess: true,
    });
    expect(
      refundPayload(
        values({ amount: '100', reason: 'other', note: '  Rabat  ', closeAccess: false }),
        49_700,
      ),
    ).toMatchObject({ reason: 'other', note: 'Rabat', closeAccess: false });
  });

  it('shows a refusal of the module as a notice', () => {
    expect(refundFailure(payment('refund-too-large'))).toBe('refund-too-large');
    expect(refundFailure(payment('not-refundable'))).toBe('not-refundable');
    expect(refundFailure(payment('stripe-unreachable'))).toBe('stripe-unreachable');
    expect(refundFailure(payment('not-ready'))).toBe('not-ready');
    expect(refundFailure(new Error('boom'))).toBe('unexpected');
  });
});

describe('ordersCsv', () => {
  it('lists the orders with their dates in the platform’s time zone, as text cells', () => {
    const csv = ordersCsv(
      [
        {
          number: 7,
          buyer: { name: 'Marta', email: '=cmd@example.com' },
          items: [{ title: 'Kurs A' }, { title: 'Ebook, PDF' }],
          total: 49_700,
          refunded: 1_000,
          currency: 'PLN',
          method: 'blik',
          status: 'partially-refunded',
          createdAt: new Date('2026-12-31T23:30:00Z'),
          paidAt: new Date('2026-12-31T23:30:00Z'),
        },
      ],
      {
        header: ['Nr', 'Kupujący'],
        status: (status) => `S:${status}`,
        method: (method) => `M:${method}`,
      },
      'Europe/Warsaw',
    );
    expect(csv).toBe(
      '\uFEFFNr,Kupujący\r\n' +
        `7,Marta,'=cmd@example.com,"Kurs A, Ebook, PDF",497.00,10.00,PLN,M:blik,S:partially-refunded,2027-01-01\r\n`,
    );
  });
});

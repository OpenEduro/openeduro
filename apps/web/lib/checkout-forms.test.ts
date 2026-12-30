import { describe, expect, it } from 'vitest';
import {
  checkoutErrors,
  checkoutNotice,
  couponRefusal,
  couponRefusalOf,
  paidThankYouPath,
  thankYouUrl,
  type CheckoutValues,
} from './checkout-forms';

const values: CheckoutValues = {
  email: 'marta@example.com',
  name: 'Marta Nowak',
  plan: 'once',
  waiver: true,
  terms: false,
  marketing: false,
};

/** A refusal of the payments module, as the action catches it. */
const refusal = (code: string) => Object.assign(new Error(code), { name: 'PaymentError', code });

describe('checkoutErrors (mockup Checkout)', () => {
  it('accepts the buyer’s details and the waiver', () => {
    expect(checkoutErrors(values, { installments: null, legal: false })).toEqual({});
    expect(
      checkoutErrors({ ...values, plan: 'installments' }, { installments: 3, legal: false }),
    ).toEqual({});
  });

  it('names each missing or wrong field', () => {
    expect(
      checkoutErrors(
        { email: ' ', name: '', plan: 'once', waiver: false, terms: false },
        { installments: null, legal: false },
      ),
    ).toEqual({
      email: { key: 'required' },
      name: { key: 'required' },
      waiver: { key: 'waiver' },
    });
    expect(
      checkoutErrors({ ...values, email: 'marta@' }, { installments: null, legal: false }),
    ).toEqual({
      email: { key: 'email' },
    });
    expect(
      checkoutErrors({ ...values, name: 'x'.repeat(121) }, { installments: null, legal: false }),
    ).toEqual({
      name: { key: 'maxLength', values: { max: 120 } },
    });
    // Installments only when the course has them.
    expect(
      checkoutErrors({ ...values, plan: 'installments' }, { installments: null, legal: false }),
    ).toEqual({
      plan: { key: 'plan' },
    });
  });

  it('asks to accept the documents only when the creator set any (ADR 0042)', () => {
    const legal = { installments: null, legal: true };
    expect(checkoutErrors(values, legal)).toEqual({ terms: { key: 'terms' } });
    expect(checkoutErrors({ ...values, terms: true }, legal)).toEqual({});
  });
});

describe('checkoutNotice', () => {
  it('shows the payments module’s refusals to the buyer', () => {
    expect(checkoutNotice(refusal('not-for-sale'))).toBe('notForSale');
    expect(checkoutNotice(refusal('not-ready'))).toBe('notReady');
    expect(checkoutNotice(refusal('stripe-unreachable'))).toBe('stripeUnreachable');
    expect(checkoutNotice(new Error('boom'))).toBe('unexpected');
  });

  it('shows the cart again when it changed since the buyer saw it (ADR 0034)', () => {
    expect(checkoutNotice(Object.assign(new Error('x'), { name: 'CartChangedError' }))).toBe(
      'changed',
    );
  });
});

describe('couponRefusal (ADR 0034)', () => {
  const coupon = (code: string) => Object.assign(new Error(code), { name: 'CouponError', code });

  it('names the coupons module’s refusal, for the coupon field', () => {
    expect(couponRefusal(coupon('used-up'))).toBe('used-up');
    expect(couponRefusal(coupon('below-minimum'))).toBe('below-minimum');
  });

  it('never tells whether an email is on a list or used the code: one neutral refusal', () => {
    expect(couponRefusal(coupon('used-by-you'))).toBe('notUsable');
    expect(couponRefusal(coupon('not-for-you'))).toBe('notUsable');
    expect(couponRefusalOf('not-for-you')).toBe('notUsable');
    expect(couponRefusalOf('not-found')).toBe('not-found');
    expect(couponRefusalOf(null)).toBeNull();
  });

  it('is null for anything else, and for codes the module does not have', () => {
    expect(couponRefusal(refusal('not-ready'))).toBeNull();
    expect(couponRefusal(new Error('boom'))).toBeNull();
    expect(couponRefusal(coupon('<script>'))).toBeNull();
  });
});

describe('paidThankYouPath (ADR 0034 D3)', () => {
  it('is the ThankYou page of an order discounted to nothing, on the same address', () => {
    expect(paidThankYouPath('cs_free_ab12')).toBe('/thank-you?session_id=cs_free_ab12');
    expect(paidThankYouPath('a b&c')).toBe('/thank-you?session_id=a%20b%26c');
  });
});

describe('thankYouUrl', () => {
  it('is the platform’s ThankYou page, with Stripe’s placeholder for the session', () => {
    expect(thankYouUrl('https://anna.example.com')).toBe(
      'https://anna.example.com/thank-you?session_id={CHECKOUT_SESSION_ID}',
    );
  });
});

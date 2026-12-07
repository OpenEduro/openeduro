import { describe, expect, it } from 'vitest';
import { checkoutErrors, checkoutNotice, thankYouUrl, type CheckoutValues } from './checkout-forms';

const values: CheckoutValues = {
  email: 'marta@example.com',
  name: 'Marta Nowak',
  plan: 'once',
  waiver: true,
};

/** A refusal of the payments module, as the action catches it. */
const refusal = (code: string) => Object.assign(new Error(code), { name: 'PaymentError', code });

describe('checkoutErrors (mockup Checkout)', () => {
  it('accepts the buyer’s details and the waiver', () => {
    expect(checkoutErrors(values, { installments: null })).toEqual({});
    expect(checkoutErrors({ ...values, plan: 'installments' }, { installments: 3 })).toEqual({});
  });

  it('names each missing or wrong field', () => {
    expect(
      checkoutErrors({ email: ' ', name: '', plan: 'once', waiver: false }, { installments: null }),
    ).toEqual({
      email: { key: 'required' },
      name: { key: 'required' },
      waiver: { key: 'waiver' },
    });
    expect(checkoutErrors({ ...values, email: 'marta@' }, { installments: null })).toEqual({
      email: { key: 'email' },
    });
    expect(checkoutErrors({ ...values, name: 'x'.repeat(121) }, { installments: null })).toEqual({
      name: { key: 'maxLength', values: { max: 120 } },
    });
    // Installments only when the course has them.
    expect(checkoutErrors({ ...values, plan: 'installments' }, { installments: null })).toEqual({
      plan: { key: 'plan' },
    });
  });
});

describe('checkoutNotice', () => {
  it('shows the payments module’s refusals to the buyer', () => {
    expect(checkoutNotice(refusal('not-for-sale'))).toBe('notForSale');
    expect(checkoutNotice(refusal('not-ready'))).toBe('notReady');
    expect(checkoutNotice(refusal('stripe-unreachable'))).toBe('stripeUnreachable');
    expect(checkoutNotice(new Error('boom'))).toBe('unexpected');
  });
});

describe('thankYouUrl', () => {
  it('is the platform’s ThankYou page, with Stripe’s placeholder for the session', () => {
    expect(thankYouUrl('https://anna.example.com')).toBe(
      'https://anna.example.com/thank-you?session_id={CHECKOUT_SESSION_ID}',
    );
  });
});

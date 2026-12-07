import { describe, expect, it } from 'vitest';
import {
  paymentFailure,
  paymentNoticeOf,
  stripeKeysErrors,
  stripeWebhookUrl,
} from './payment-forms';

const keys = {
  secretKey: 'sk_test_51AnnaSecret',
  publishableKey: 'pk_test_51AnnaPublic',
  webhookSecret: 'whsec_annaWebhook',
};

/** A refusal of the payments module, as the action catches it. */
const refusal = (code: string) => Object.assign(new Error(code), { name: 'PaymentError', code });

describe('stripeKeysErrors (mockup SettingsPayments, own keys)', () => {
  it('accepts the three values of one Stripe mode', () => {
    expect(stripeKeysErrors(keys)).toEqual({});
    expect(
      stripeKeysErrors({
        ...keys,
        secretKey: ' sk_live_51AnnaSecret ',
        publishableKey: 'pk_live_51AnnaPublic',
      }),
    ).toEqual({});
  });

  it('names a missing or wrong value, and keys of two modes', () => {
    expect(stripeKeysErrors({ secretKey: '', publishableKey: '', webhookSecret: '' })).toEqual({
      secretKey: { key: 'required' },
      publishableKey: { key: 'required' },
      webhookSecret: { key: 'required' },
    });
    expect(
      stripeKeysErrors({
        secretKey: 'pk_test_51AnnaSecret',
        publishableKey: 'sk_test_51AnnaPublic',
        webhookSecret: 'annaWebhook',
      }),
    ).toEqual({
      secretKey: { key: 'secretKey' },
      publishableKey: { key: 'publishableKey' },
      webhookSecret: { key: 'webhookSecret' },
    });
    expect(stripeKeysErrors({ ...keys, publishableKey: 'pk_live_51AnnaPublic' })).toEqual({
      publishableKey: { key: 'keyModes' },
    });
  });
});

describe('paymentFailure', () => {
  it('shows the payments module’s refusals', () => {
    expect(paymentFailure(refusal('invalid-keys'))).toEqual({
      kind: 'fields',
      fields: { secretKey: { key: 'keysRejected' } },
    });
    expect(paymentFailure(refusal('stripe-unreachable'))).toEqual({
      kind: 'notice',
      notice: 'stripeUnreachable',
    });
    expect(paymentFailure(refusal('not-ready'))).toEqual({ kind: 'notice', notice: 'linked' });
    expect(paymentFailure(refusal('no-platform'))).toEqual({
      kind: 'notice',
      notice: 'noPlatform',
    });
    expect(paymentFailure(new Error('boom'))).toEqual({ kind: 'notice', notice: 'unexpected' });
  });

  it('reads a notice back from the settings page’s address, and nothing else', () => {
    expect(paymentNoticeOf('stripeUnreachable')).toBe('stripeUnreachable');
    expect(paymentNoticeOf(['noPlatform'])).toBe('noPlatform');
    expect(paymentNoticeOf('<script>')).toBeNull();
    expect(paymentNoticeOf(undefined)).toBeNull();
  });
});

describe('stripeWebhookUrl', () => {
  it('is the platform’s own webhook on the app’s address', () => {
    expect(stripeWebhookUrl('https://app.example.com/', 'f3b9')).toBe(
      'https://app.example.com/api/webhooks/stripe/f3b9',
    );
  });
});

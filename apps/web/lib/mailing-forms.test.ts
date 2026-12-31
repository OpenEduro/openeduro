import { describe, expect, it } from 'vitest';
import {
  emptyMailing,
  mailingErrors,
  mailingFailure,
  mailingPayload,
  mailingWebhookUrl,
} from './mailing-forms';

// ADR 0048: the settings' mailing form; the module validates everything again.

const values = (over = {}) => ({ ...emptyMailing(), ...over });

describe('the mailing form', () => {
  it('asks for a key unless the same service has one saved', () => {
    expect(mailingErrors(values(), null)).toEqual({});
    const mailerLite = values({ provider: 'mailerlite' });
    expect(mailingErrors(mailerLite, null)).toEqual({ apiKey: 'keyRequired' });
    expect(mailingErrors(mailerLite, { provider: 'mailerlite', account: null })).toEqual({});
    expect(mailingErrors(values({ provider: 'mailerlite', apiKey: 'zły klucz' }), null)).toEqual({
      apiKey: 'keyFormat',
    });
  });

  it('asks ActiveCampaign for the account, and for the list once the key was tested', () => {
    const anna = { provider: 'activecampaign', apiKey: 'k', account: 'https://anna.api-us1.com' };
    expect(mailingErrors(values({ ...anna, account: '' }), null)).toEqual({
      account: 'accountRequired',
      listId: 'listRequired',
    });
    expect(mailingErrors(values({ ...anna, account: 'evil.test' }), null, 'test')).toEqual({
      account: 'accountFormat',
    });
    expect(mailingErrors(values(anna), null, 'test')).toEqual({});
    // A saved key is for the saved account only.
    const saved = { provider: 'activecampaign', account: 'anna' } as const;
    expect(mailingErrors(values({ ...anna, apiKey: '' }), saved, 'test')).toEqual({});
    expect(mailingErrors(values({ ...anna, apiKey: '', account: 'jan' }), saved, 'test')).toEqual({
      apiKey: 'keyRequired',
    });
    expect(mailingPayload(values({ ...anna, listId: '3' }))).toEqual({ ...anna, listId: '3' });
    expect(mailingPayload(values({ provider: 'mailerlite', apiKey: ' k ' }))).toEqual({
      provider: 'mailerlite',
      apiKey: ' k ',
    });
    expect(mailingPayload(values())).toBeNull();
  });

  it('shows a refusal at its field, or above the form', () => {
    const of = (code: string) => mailingFailure(Object.assign(new Error('x'), { code }));
    expect(of('invalid-credentials')).toEqual({ fields: { apiKey: 'keyRefused' } });
    expect(of('key-required')).toEqual({ fields: { apiKey: 'keyRequired' } });
    expect(of('list-required')).toEqual({ fields: { listId: 'listRequired' } });
    expect(of('unreachable')).toEqual({ notice: 'unreachable' });
    expect(of('rejected')).toEqual({ notice: 'rejected' });
    expect(mailingFailure('x')).toEqual({ notice: 'unexpected' });
  });

  it('names the address the service calls', () => {
    expect(mailingWebhookUrl('https://app.example.com/', 'abc')).toBe(
      'https://app.example.com/api/webhooks/mailing/abc',
    );
  });
});

import { BookingError, ServiceError } from '@openeduro/booking';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { calendarNotice, googleResult, zoomErrors } from './calendar-forms';
import { consentCookie, googleRedirectUri, packConsent, unpackConsent } from './google-consent';

describe('zoomErrors', () => {
  it('asks for all three keys, as Zoom writes them', () => {
    const keys = { accountId: 'aB3_x-9', clientId: 'Cd4', clientSecret: 'Ef5' };
    expect(zoomErrors(keys)).toEqual({});
    expect(zoomErrors({ ...keys, accountId: ' ', clientSecret: 'two words' })).toEqual({
      accountId: 'required',
      clientSecret: 'format',
    });
  });
});

describe('calendarNotice', () => {
  it('says what a service or the module refused, and hides everything else', () => {
    expect(calendarNotice(new ServiceError('unreachable'))).toBe('unreachable');
    expect(calendarNotice(new ServiceError('invalid-credentials'))).toBe('refused');
    expect(calendarNotice(new ServiceError('missing-scopes'))).toBe('missingScopes');
    expect(calendarNotice(new ServiceError('api-disabled'))).toBe('apiDisabled');
    expect(calendarNotice(new BookingError('in-use'))).toBe('inUse');
    expect(calendarNotice(new Error('secret inside'))).toBe('unexpected');
  });
});

describe('googleResult', () => {
  it('takes only what the way back writes', () => {
    expect(googleResult('connected')).toBe('connected');
    expect(googleResult('denied')).toBe('denied');
    expect(googleResult('<b>')).toBeNull();
    expect(googleResult(['connected'])).toBeNull();
    expect(googleResult(undefined)).toBeNull();
  });
});

describe('the way to Google and back', () => {
  afterEach(() => vi.unstubAllEnvs());
  const tenantId = '0190a000-0000-7000-8000-000000000001';
  const kept = packConsent({ tenantId, state: 'state-1', verifier: 'verifier-1' });

  it('accepts only the browser, the platform and the state that left', () => {
    expect(unpackConsent(kept, { tenantId, state: 'state-1' })?.verifier).toBe('verifier-1');
    expect(unpackConsent(kept, { tenantId, state: 'state-2' })).toBeNull();
    expect(unpackConsent(kept, { tenantId, state: '' })).toBeNull();
    const other = '0190a000-0000-7000-8000-000000000002';
    expect(unpackConsent(kept, { tenantId: other, state: 'state-1' })).toBeNull();
    expect(unpackConsent(undefined, { tenantId, state: 'state-1' })).toBeNull();
    expect(unpackConsent('{"state":"state-1"}', { tenantId, state: 'state-1' })).toBeNull();
  });

  it('binds the cookie to the panel’s own address on https', () => {
    vi.stubEnv('BETTER_AUTH_URL', 'https://app.example.com/');
    expect(googleRedirectUri()).toBe('https://app.example.com/api/calendar/google');
    expect(consentCookie()).toMatchObject({
      name: '__Host-openeduro-google',
      options: { secure: true, httpOnly: true, path: '/', sameSite: 'lax' },
    });
    vi.stubEnv('BETTER_AUTH_URL', 'http://localhost:3000');
    expect(consentCookie().name).not.toContain('__Host-');
  });
});

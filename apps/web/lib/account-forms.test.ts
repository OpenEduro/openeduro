import { describe, expect, it } from 'vitest';
import {
  accountFailure,
  normalizeCode,
  passwordChangeErrors,
  profileErrors,
  studentPasswordErrors,
  twoFactorLoginFailure,
} from './account-forms';

describe('profileErrors (mockup Account)', () => {
  it('checks the name and the email with the shared rules', () => {
    expect(profileErrors({ name: 'Anna Kowalska', email: 'anna@domena.pl' })).toEqual({});
    expect(profileErrors({ name: '', email: 'anna@domena' })).toEqual({
      name: { key: 'required' },
      email: { key: 'email' },
    });
  });
});

describe('passwordChangeErrors', () => {
  it('asks for nothing while the new password is empty', () => {
    expect(passwordChangeErrors({ current: '', next: '', repeat: '' })).toEqual({});
  });

  it('needs the current password, a valid new one and the same again', () => {
    expect(passwordChangeErrors({ current: '', next: 'abc12', repeat: 'abc13' })).toEqual({
      current: { key: 'required' },
      next: { key: 'minLength', values: { min: 10 } },
      repeat: { key: 'mismatch' },
    });
  });
});

describe('accountFailure (Better Auth answers on the account screen)', () => {
  it.each([
    [
      { status: 400, code: 'INVALID_PASSWORD' },
      { field: 'current', error: { key: 'wrongPassword' } },
    ],
    [
      { status: 401, code: 'INVALID_CODE' },
      { field: 'code', error: { key: 'code' } },
    ],
    [
      { status: 400, code: 'EMAIL_IS_THE_SAME' },
      { field: 'email', error: { key: 'sameEmail' } },
    ],
    [{ status: 403, code: 'SESSION_NOT_FRESH' }, { notice: 'sessionNotFresh' }],
    [{ status: 429 }, { notice: 'tooManyAttempts' }],
    [{ status: 500 }, { notice: 'unexpected' }],
  ])('maps %j', (failure, result) => {
    expect(accountFailure(failure)).toEqual(result);
  });
});

describe('twoFactorLoginFailure (code screen after the password)', () => {
  it('marks the code when it is wrong', () => {
    expect(twoFactorLoginFailure({ status: 401, code: 'INVALID_CODE' })).toEqual({
      field: 'code',
      error: { key: 'code' },
    });
    expect(twoFactorLoginFailure({ status: 401, code: 'INVALID_BACKUP_CODE' })).toEqual({
      field: 'code',
      error: { key: 'code' },
    });
  });

  it('asks to sign in again when the challenge expired or ran out of attempts', () => {
    expect(twoFactorLoginFailure({ status: 401, code: 'INVALID_TWO_FACTOR_COOKIE' })).toEqual({
      notice: 'expired',
    });
    expect(
      twoFactorLoginFailure({ status: 400, code: 'TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE' }),
    ).toEqual({ notice: 'expired' });
  });

  it('reports rate limits and anything else as notices', () => {
    expect(twoFactorLoginFailure({ status: 429 })).toEqual({ notice: 'tooManyAttempts' });
    expect(twoFactorLoginFailure({ status: 0 })).toEqual({ notice: 'unexpected' });
  });
});

describe('normalizeCode', () => {
  it('drops the spaces authenticator apps show inside codes, and keeps the dash of backup codes', () => {
    expect(normalizeCode(' 123 456 ')).toBe('123456');
    expect(normalizeCode('a1b2c-d3e4f')).toBe('a1b2c-d3e4f');
    expect(normalizeCode('12\u00a034')).toBe('1234');
  });
});

describe('studentPasswordErrors (ADR 0041)', () => {
  it('asks a student without a password only for the new one, twice', () => {
    const first = { current: '', next: 'haslo12345', repeat: 'haslo12345' };
    expect(studentPasswordErrors(first, false)).toEqual({});
    expect(studentPasswordErrors({ ...first, repeat: 'inne' }, false)).toEqual({
      repeat: { key: 'mismatch' },
    });
    expect(studentPasswordErrors({ current: '', next: '', repeat: '' }, false)).toEqual({});
  });

  it('asks a student with a password for the current one too', () => {
    expect(
      studentPasswordErrors({ current: '', next: 'haslo12345', repeat: 'haslo12345' }, true),
    ).toEqual({ current: { key: 'required' } });
  });
});

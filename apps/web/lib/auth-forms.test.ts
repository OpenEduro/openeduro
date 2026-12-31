import { describe, expect, it } from 'vitest';
import {
  emailError,
  failureNotice,
  fieldErrorFor,
  isExpiredResetLink,
  loginNotice,
  studentLinkNotice,
  studentSignInNotice,
  nameError,
  newPasswordError,
  repeatError,
  requiredError,
} from './auth-forms';

describe('field errors (validation messages of the auth mockups)', () => {
  it('requires a value; spaces alone do not count', () => {
    expect(requiredError('')).toEqual({ key: 'required' });
    expect(requiredError('   ')).toEqual({ key: 'required' });
    expect(requiredError('x')).toBeUndefined();
  });

  it.each([
    ['', { key: 'required' }],
    ['anna@domena', { key: 'email' }],
    [' anna@domena.pl ', undefined],
  ])('checks the email %j', (value, error) => {
    expect(emailError(value)).toEqual(error);
  });

  it.each([
    ['', { key: 'required' }],
    ['A', { key: 'minLength', values: { min: 2 } }],
    ['x'.repeat(81), { key: 'maxLength', values: { max: 80, count: 81 } }],
    // The form sends the trimmed name, so surrounding spaces do not count (code review).
    [` ${'x'.repeat(80)} `, undefined],
    ['Anna Kowalska', undefined],
  ])('checks the name %j with the shared rules', (value, error) => {
    expect(nameError(value)).toEqual(error);
  });

  it.each([
    ['', { key: 'required' }],
    ['abc12', { key: 'minLength', values: { min: 10 } }],
    ['onlyletters', { key: 'letterAndDigit' }],
    [`a1${'x'.repeat(127)}`, { key: 'maxLength', values: { max: 128, count: 129 } }],
    ['Correct horse 42', undefined],
  ])('checks the new password %j with the shared rules', (value, error) => {
    expect(newPasswordError(value)).toEqual(error);
  });

  it('asks to repeat the password exactly', () => {
    expect(repeatError('Correct horse 42', '')).toEqual({ key: 'required' });
    expect(repeatError('Correct horse 42', 'Correct horse 43')).toEqual({ key: 'mismatch' });
    expect(repeatError('Correct horse 42', 'Correct horse 42')).toBeUndefined();
  });
});

describe('failureNotice (Better Auth answers shown above the form)', () => {
  it.each([
    [
      { status: 401, code: 'INVALID_EMAIL_OR_PASSWORD' },
      { tone: 'error', key: 'invalidCredentials' },
    ],
    [
      { status: 403, code: 'EMAIL_NOT_VERIFIED' },
      { tone: 'error', key: 'emailNotVerified' },
    ],
    [
      { status: 429, retryAfterSeconds: 61 },
      { tone: 'error', key: 'tooManyAttempts', values: { minutes: 2 } },
    ],
    [{ status: 429 }, { tone: 'error', key: 'tooManyAttempts', values: { minutes: 1 } }],
    [
      { status: 403, code: 'SIGN_UP_CLOSED' },
      { tone: 'error', key: 'signUpClosed' },
    ],
    [{ status: 500 }, { tone: 'error', key: 'unexpected' }],
    [{ status: 0 }, { tone: 'error', key: 'unexpected' }],
  ])('maps %j', (failure, notice) => {
    expect(failureNotice(failure)).toEqual(notice);
  });
});

describe('fieldErrorFor (answers that belong to one field)', () => {
  it('puts an existing account on the email field (ADR 0009)', () => {
    expect(fieldErrorFor({ status: 422, code: 'USER_ALREADY_EXISTS' })).toEqual({
      field: 'email',
      error: { key: 'emailTaken' },
    });
  });

  it('puts an address the server refuses on the email field', () => {
    expect(fieldErrorFor({ status: 400, code: 'INVALID_EMAIL' })).toEqual({
      field: 'email',
      error: { key: 'email' },
    });
  });

  it('leaves other answers to the notice', () => {
    expect(fieldErrorFor({ status: 401, code: 'INVALID_EMAIL_OR_PASSWORD' })).toBeUndefined();
  });
});

describe('loginNotice (where the verification link and Google send people back)', () => {
  it('confirms a verified address', () => {
    expect(loginNotice({ verified: '1' })).toEqual({ tone: 'success', key: 'verified' });
  });

  it.each(['TOKEN_EXPIRED', 'INVALID_TOKEN', 'USER_NOT_FOUND', 'INVALID_USER'])(
    'reports a bad verification link (%s), even with verified=1',
    (error) => {
      expect(loginNotice({ verified: '1', error })).toEqual({
        tone: 'error',
        key: 'verifyLinkInvalid',
      });
    },
  );

  it('tells that Google matched an existing account (ADR 0013)', () => {
    expect(loginNotice({ error: 'account_not_linked' })).toEqual({
      tone: 'error',
      key: 'googleAccountExists',
    });
  });

  it('explains that Google made no account because sign-up is closed (ADR 0047)', () => {
    const error = 'unable_to_create_user';
    expect(loginNotice({ error, signUpOpen: false })).toEqual({
      tone: 'error',
      key: 'googleSignUpClosed',
    });
    // While sign-up is open the same code means that saving the account failed.
    expect(loginNotice({ error, signUpOpen: true })).toEqual({
      tone: 'error',
      key: 'signInFailed',
    });
  });

  it('reports any other error generically and ignores unknown parameters', () => {
    expect(loginNotice({ error: 'state_not_found' })).toEqual({
      tone: 'error',
      key: 'signInFailed',
    });
    expect(loginNotice({})).toBeUndefined();
    expect(loginNotice({ verified: 'yes' })).toBeUndefined();
  });
});

describe('isExpiredResetLink', () => {
  it('recognises a used or expired reset token', () => {
    expect(isExpiredResetLink({ status: 400, code: 'INVALID_TOKEN' })).toBe(true);
    expect(isExpiredResetLink({ status: 400, code: 'PASSWORD_TOO_SHORT' })).toBe(false);
  });
});

describe('the student login page (mockup StudentLogin)', () => {
  it('points a student whose address is not confirmed yet to the emailed link', () => {
    expect(studentSignInNotice({ status: 403, code: 'EMAIL_NOT_VERIFIED' })).toEqual({
      tone: 'error',
      key: 'useSignInLink',
    });
    expect(studentSignInNotice({ status: 401, code: 'INVALID_EMAIL_OR_PASSWORD' })).toEqual({
      tone: 'error',
      key: 'invalidCredentials',
    });
    expect(studentSignInNotice({ status: 429, retryAfterSeconds: 61 })).toEqual({
      tone: 'error',
      key: 'tooManyAttempts',
      values: { minutes: 2 },
    });
  });

  it('explains a used or expired sign-in link', () => {
    expect(studentLinkNotice(undefined)).toBeUndefined();
    expect(studentLinkNotice('INVALID_TOKEN')).toEqual({ tone: 'error', key: 'linkExpired' });
    expect(studentLinkNotice('failed_to_create_session')).toEqual({
      tone: 'error',
      key: 'signInFailed',
    });
  });
});

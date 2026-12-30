import type { AuthFailure } from './auth-forms';
import {
  emailError,
  nameError,
  newPasswordError,
  repeatError,
  type FieldError,
  type FieldErrorKey,
} from './auth-forms';

// What the account screen (mockup Account, PLAN 1.7) shows for its fields and for Better Auth's answers. Messages
// live under `web.account.errors`.

/** The sign-up keys plus the answers only the account screen gets. */
export interface AccountFieldError {
  key: FieldErrorKey | 'wrongPassword' | 'code' | 'sameEmail';
  values?: Record<string, number>;
}

type Errors<F extends string> = Partial<Record<F, AccountFieldError>>;

function only<F extends string>(errors: Record<F, FieldError | undefined>): Errors<F> {
  return Object.fromEntries(
    Object.entries(errors).filter(([, error]) => error !== undefined),
  ) as Errors<F>;
}

export function profileErrors(values: { name: string; email: string }): Errors<'name' | 'email'> {
  return only({ name: nameError(values.name), email: emailError(values.email) });
}

/** The password section only counts once a new password is typed. */
export function passwordChangeErrors(values: {
  current: string;
  next: string;
  repeat: string;
}): Errors<'current' | 'next' | 'repeat'> {
  if (values.next === '' && values.repeat === '' && values.current === '') return {};
  return only({
    current: values.current === '' ? { key: 'required' } : undefined,
    next: newPasswordError(values.next),
    repeat: repeatError(values.next, values.repeat),
  });
}

/** The student's password section (ADR 0041): one who has no password yet gives no current one. */
export function studentPasswordErrors(
  values: { current: string; next: string; repeat: string },
  hasPassword: boolean,
): Errors<'current' | 'next' | 'repeat'> {
  if (hasPassword) return passwordChangeErrors(values);
  if (values.next === '' && values.repeat === '') return {};
  return only({
    next: newPasswordError(values.next),
    repeat: repeatError(values.next, values.repeat),
    current: undefined,
  });
}

export type AccountNotice = 'sessionNotFresh' | 'tooManyAttempts' | 'unexpected';

const FIELD_ANSWERS: Record<string, { field: string; error: AccountFieldError }> = {
  INVALID_PASSWORD: { field: 'current', error: { key: 'wrongPassword' } },
  INVALID_CODE: { field: 'code', error: { key: 'code' } },
  INVALID_BACKUP_CODE: { field: 'code', error: { key: 'code' } },
  EMAIL_IS_THE_SAME: { field: 'email', error: { key: 'sameEmail' } },
};

/** A Better Auth answer as a field error, or as a notice above the section. */
export function accountFailure(
  failure: AuthFailure,
): { field: string; error: AccountFieldError } | { notice: AccountNotice } {
  const field = failure.code ? FIELD_ANSWERS[failure.code] : undefined;
  if (field) return field;
  if (failure.code === 'SESSION_NOT_FRESH') return { notice: 'sessionNotFresh' };
  if (failure.status === 429) return { notice: 'tooManyAttempts' };
  return { notice: 'unexpected' };
}

/** The 2FA challenge after the password is gone: expired, or used up by wrong codes (Better Auth `twoFactor`). */
const EXPIRED_CHALLENGE = new Set([
  'INVALID_TWO_FACTOR_COOKIE',
  'TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE',
]);

/** A Better Auth answer on the sign-in code screen: the code field, or a notice ("expired" sends back to login). */
export function twoFactorLoginFailure(
  failure: AuthFailure,
): { field: 'code'; error: AccountFieldError } | { notice: AccountNotice | 'expired' } {
  if (failure.code && EXPIRED_CHALLENGE.has(failure.code)) return { notice: 'expired' };
  if (failure.code === 'INVALID_CODE' || failure.code === 'INVALID_BACKUP_CODE') {
    return { field: 'code', error: { key: 'code' } };
  }
  return { notice: failure.status === 429 ? 'tooManyAttempts' : 'unexpected' };
}

/** A TOTP or backup code as typed: authenticator apps show "123 456"; Better Auth's backup codes keep their dash. */
export function normalizeCode(value: string): string {
  return value.replace(/\s/g, '');
}

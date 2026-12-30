import {
  NAME_MAX_LENGTH,
  NAME_MIN_LENGTH,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  isEmailAddress,
  nameProblem,
  passwordProblem,
} from '@openeduro/auth/rules';

// What the auth screens (PLAN 1.2b) show for each input and each Better Auth answer. Messages live under
// `web.auth.errors` / `web.auth.notices`; these helpers only pick the key and its ICU values.

/** Where verification links lead (sign-up, and sign-in before confirming the address, ADR 0013). */
export const VERIFIED_CALLBACK = '/login?verified=1';

export type FieldErrorKey =
  'required' | 'email' | 'minLength' | 'maxLength' | 'letterAndDigit' | 'mismatch' | 'emailTaken';

export interface FieldError {
  key: FieldErrorKey;
  values?: Record<string, number>;
}

export type NoticeKey =
  | 'invalidCredentials'
  | 'emailNotVerified'
  | 'tooManyAttempts'
  | 'unexpected'
  | 'verified'
  | 'verifyLinkInvalid'
  | 'googleAccountExists'
  | 'signInFailed'
  | 'linkExpired'
  | 'useSignInLink'
  | 'signUpClosed'
  | 'googleSignUpClosed';

export interface Notice {
  tone: 'error' | 'success';
  key: NoticeKey;
  values?: Record<string, number>;
}

/** A failed call to `/api/auth/*`: the HTTP status (0 when the request never got an answer) and Better Auth's code. */
export interface AuthFailure {
  status: number;
  code?: string;
  retryAfterSeconds?: number;
}

export function requiredError(value: string): FieldError | undefined {
  return value.trim() === '' ? { key: 'required' } : undefined;
}

export function emailError(value: string): FieldError | undefined {
  return requiredError(value) ?? (isEmailAddress(value.trim()) ? undefined : { key: 'email' });
}

/** The name as the form sends it: trimmed, so surrounding spaces count neither here nor on the server. */
export function nameError(value: string): FieldError | undefined {
  const name = value.trim();
  const missing = requiredError(name);
  if (missing || !nameProblem(name)) return missing;
  return name.length < NAME_MIN_LENGTH
    ? { key: 'minLength', values: { min: NAME_MIN_LENGTH } }
    : { key: 'maxLength', values: { max: NAME_MAX_LENGTH, count: name.length } };
}

const PASSWORD_ERRORS = {
  PASSWORD_TOO_SHORT: () => ({ key: 'minLength', values: { min: PASSWORD_MIN_LENGTH } }),
  PASSWORD_TOO_LONG: (count: number) => ({
    key: 'maxLength',
    values: { max: PASSWORD_MAX_LENGTH, count },
  }),
  PASSWORD_NEEDS_LETTER_AND_DIGIT: () => ({ key: 'letterAndDigit' }),
} satisfies Record<NonNullable<ReturnType<typeof passwordProblem>>, (count: number) => FieldError>;

/** A password being set (sign-up, reset): the shared account rules (ADR 0009). */
export function newPasswordError(value: string): FieldError | undefined {
  if (value === '') return { key: 'required' };
  const problem = passwordProblem(value);
  return problem ? PASSWORD_ERRORS[problem](value.length) : undefined;
}

export function repeatError(password: string, repeat: string): FieldError | undefined {
  if (repeat === '') return { key: 'required' };
  return repeat === password ? undefined : { key: 'mismatch' };
}

const SECONDS_PER_MINUTE = 60;

export function failureNotice(failure: AuthFailure): Notice {
  if (failure.status === 429) {
    const minutes = Math.max(1, Math.ceil((failure.retryAfterSeconds ?? 0) / SECONDS_PER_MINUTE));
    return { tone: 'error', key: 'tooManyAttempts', values: { minutes } };
  }
  if (failure.code === 'INVALID_EMAIL_OR_PASSWORD')
    return { tone: 'error', key: 'invalidCredentials' };
  if (failure.code === 'EMAIL_NOT_VERIFIED') return { tone: 'error', key: 'emailNotVerified' };
  // The platform was created after the form opened (ADR 0047).
  if (failure.code === 'SIGN_UP_CLOSED') return { tone: 'error', key: 'signUpClosed' };
  return { tone: 'error', key: 'unexpected' };
}

/** Answers about a single field, shown under it instead of above the form. */
export function fieldErrorFor(
  failure: AuthFailure,
): { field: 'email'; error: FieldError } | undefined {
  if (failure.code === 'USER_ALREADY_EXISTS')
    return { field: 'email', error: { key: 'emailTaken' } };
  if (failure.code === 'INVALID_EMAIL') return { field: 'email', error: { key: 'email' } };
  return undefined;
}

/** Errors Better Auth appends to the verification link's callback (`/login?verified=1`). */
const VERIFICATION_ERRORS = new Set([
  'TOKEN_EXPIRED',
  'INVALID_TOKEN',
  'USER_NOT_FOUND',
  'INVALID_USER',
]);

/** The notice for `/login` after the verification link or Google sends the user back to it. */
export function loginNotice(query: {
  verified?: string;
  error?: string;
  signUpOpen?: boolean;
}): Notice | undefined {
  if (query.error === 'account_not_linked') return { tone: 'error', key: 'googleAccountExists' };
  if (query.error === 'unable_to_create_user' && query.signUpOpen === false) {
    return { tone: 'error', key: 'googleSignUpClosed' };
  }
  if (query.error) {
    return VERIFICATION_ERRORS.has(query.error)
      ? { tone: 'error', key: 'verifyLinkInvalid' }
      : { tone: 'error', key: 'signInFailed' };
  }
  return query.verified === '1' ? { tone: 'success', key: 'verified' } : undefined;
}

/**
 * A student's password sign-in on the platform's login page (mockup StudentLogin). An address that is not confirmed
 * yet belongs to a student added by the creator: the emailed link confirms it, so they are pointed to it.
 */
export function studentSignInNotice(failure: AuthFailure): Notice {
  if (failure.code === 'EMAIL_NOT_VERIFIED') return { tone: 'error', key: 'useSignInLink' };
  return failureNotice(failure);
}

/** The notice for `/learn/login` when a sign-in link sends the student back with `?error=…` (used or expired). */
export function studentLinkNotice(error: string | undefined): Notice | undefined {
  if (!error) return undefined;
  return error === 'INVALID_TOKEN'
    ? { tone: 'error', key: 'linkExpired' }
    : { tone: 'error', key: 'signInFailed' };
}

export function isExpiredResetLink(failure: AuthFailure): boolean {
  return failure.code === 'INVALID_TOKEN';
}

import {
  PLATFORM_NAME_MAX_LENGTH,
  PLATFORM_NAME_MIN_LENGTH,
  platformAddressProblem,
  platformNameProblem,
} from '@openeduro/auth/rules';
import type { AboutInput } from '@openeduro/organization';
import { ROLE_OTHER_MAX_LENGTH, ROLE_OTHER_MIN_LENGTH } from '@openeduro/organization/rules';

// What the onboarding wizard (PLAN 1.6, ADR 0014) shows for each field and each answer of the server. Messages
// live under `web.onboarding.errors`; these helpers only pick the key and its ICU values.

export type OnboardingErrorKey =
  | 'required'
  | 'minLength'
  | 'maxLength'
  | 'offers'
  | 'nameLength'
  | 'nameCharacters'
  | 'addressFormat'
  | 'addressTaken'
  | 'chooseLocale'
  | 'chooseCurrency'
  | 'chooseTimeZone';

export interface OnboardingFieldError {
  key: OnboardingErrorKey;
  values?: Record<string, number>;
}

type Errors<F extends string> = Partial<Record<F, OnboardingFieldError>>;

export interface AboutValues {
  role: string;
  roleOther: string;
  offers: readonly string[];
  origin: string;
}

export interface PlatformValues {
  name: string;
  address: string;
}

export interface LocaleValues {
  locale: string;
  currency: string;
  timeZone: string;
}

/** Errors for a trimmed text field with a length range; empty means "required". */
function lengthError(value: string, min: number, max: number): OnboardingFieldError | undefined {
  const text = value.trim();
  if (text === '') return { key: 'required' };
  if (text.length < min) return { key: 'minLength', values: { min } };
  if (text.length > max) return { key: 'maxLength', values: { max, count: text.length } };
  return undefined;
}

/** Drops fields without an error, so `{}` means the step is valid. */
function only<F extends string>(errors: Record<F, OnboardingFieldError | undefined>): Errors<F> {
  return Object.fromEntries(
    Object.entries(errors).filter(([, error]) => error !== undefined),
  ) as Errors<F>;
}

export function aboutErrors(values: AboutValues): Errors<'roleOther' | 'offers'> {
  return only({
    roleOther:
      values.role === 'other'
        ? lengthError(values.roleOther, ROLE_OTHER_MIN_LENGTH, ROLE_OTHER_MAX_LENGTH)
        : undefined,
    offers: values.offers.length === 0 ? { key: 'offers' } : undefined,
  });
}

function addressError(address: string): OnboardingFieldError | undefined {
  if (address === '') return { key: 'required' };
  const problem = platformAddressProblem(address);
  if (problem === 'PLATFORM_ADDRESS_FORMAT') return { key: 'addressFormat' };
  return problem === 'PLATFORM_ADDRESS_RESERVED' ? { key: 'addressTaken' } : undefined;
}

function nameError(name: string): OnboardingFieldError | undefined {
  const length = lengthError(name, PLATFORM_NAME_MIN_LENGTH, PLATFORM_NAME_MAX_LENGTH);
  if (length) return length;
  return platformNameProblem(name.trim()) === 'PLATFORM_NAME_CHARACTERS'
    ? { key: 'nameCharacters' }
    : undefined;
}

export function platformErrors(values: PlatformValues): Errors<'name' | 'address'> {
  return only({ name: nameError(values.name), address: addressError(values.address) });
}

/**
 * The "O Tobie" answers the platform step sends: only answers the creator gave in this wizard or saved before, never
 * the defaults of a step that was skipped or not reached (e.g. after resuming). The server validates them again.
 */
export function aboutPayload({
  values,
  answered,
  skipped,
}: {
  values: AboutValues;
  answered: boolean;
  skipped: boolean;
}): AboutInput | null {
  if (!answered || skipped) return null;
  const answers = { role: values.role, offers: [...values.offers], origin: values.origin };
  // The values come from the module's own option lists; ABOUT_SCHEMA checks them on the server.
  return (
    values.role === 'other' ? { ...answers, roleOther: values.roleOther } : answers
  ) as AboutInput;
}

export function localeErrors(values: LocaleValues): Errors<'locale' | 'currency' | 'timeZone'> {
  return only({
    locale: values.locale ? undefined : { key: 'chooseLocale' },
    currency: values.currency ? undefined : { key: 'chooseCurrency' },
    timeZone: values.timeZone ? undefined : { key: 'chooseTimeZone' },
  });
}

const ADDRESS_TAKEN = new Set([
  'PLATFORM_ADDRESS_RESERVED',
  'ORGANIZATION_ALREADY_EXISTS',
  'ORGANIZATION_SLUG_ALREADY_TAKEN',
]);

/** How a refused platform save is shown: under a field, as "this installation has a platform", or generically. */
export function platformFailure(
  code: string,
): { field: 'name' | 'address'; error: OnboardingFieldError } | 'blocked' | 'unexpected' {
  if (code === 'PLATFORM_NAME_LENGTH') return { field: 'name', error: { key: 'nameLength' } };
  if (code === 'PLATFORM_NAME_CHARACTERS') {
    return { field: 'name', error: { key: 'nameCharacters' } };
  }
  if (code === 'PLATFORM_ADDRESS_FORMAT') {
    return { field: 'address', error: { key: 'addressFormat' } };
  }
  if (ADDRESS_TAKEN.has(code)) return { field: 'address', error: { key: 'addressTaken' } };
  if (code === 'YOU_ARE_NOT_ALLOWED_TO_CREATE_A_NEW_ORGANIZATION') return 'blocked';
  return 'unexpected';
}

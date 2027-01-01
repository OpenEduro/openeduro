import {
  PLATFORM_NAME_MAX_LENGTH,
  PLATFORM_NAME_MIN_LENGTH,
  platformAddressProblem,
  platformNameProblem,
} from '@openeduro/auth/rules';
import type { FirstCourseInput } from '@openeduro/courses';
import {
  COURSE_TITLE_MAX_LENGTH,
  COURSE_TITLE_MIN_LENGTH,
  FIRST_COURSE_STARTS,
} from '@openeduro/courses/rules';
import type { AboutInput, SellerInput } from '@openeduro/organization';
import { courseFailure } from './course-forms';
import {
  CITY_MAX_LENGTH,
  CITY_MIN_LENGTH,
  MIN_BRAND_CONTRAST,
  POSTAL_CODE,
  ROLE_OTHER_MAX_LENGTH,
  ROLE_OTHER_MIN_LENGTH,
  SELLER_NAME_MAX_LENGTH,
  SELLER_NAME_MIN_LENGTH,
  STREET_MAX_LENGTH,
  STREET_MIN_LENGTH,
  CATALOGUE_HEADLINE_MAX_LENGTH,
  CATALOGUE_TAGLINE_MAX_LENGTH,
  LOCALES,
  contrastWithWhite,
  isHexColor,
  isNip,
} from '@openeduro/organization/rules';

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
  | 'chooseTimeZone'
  | 'colorFormat'
  | 'colorContrast'
  | 'nip'
  | 'chooseVat'
  | 'postalCode';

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

export interface BrandValues {
  color: string;
}

/** The settings screen "Marka i wygląd" (mockup SettingsBrand). */
export interface BrandSettingsValues extends BrandValues {
  name: string;
  /** The id of the public pages' theme. */
  theme: string;
  locale: string;
  /** The catalogue's own headline and the line under it; empty for none. */
  headline: string;
  tagline: string;
}

export type BrandSettingsErrors = Errors<'name' | 'color' | 'locale' | 'headline' | 'tagline'>;

export interface SellerValues {
  kind: string;
  name: string;
  taxId: string;
  vatStatus: string;
  street: string;
  postalCode: string;
  city: string;
}

export interface LocaleValues {
  locale: string;
  currency: string;
  timeZone: string;
}

/** Step "Pierwszy kurs" (PLAN 2.3c): how the course starts (a template or `empty`) and its name. */
export interface FirstCourseValues {
  start: string;
  title: string;
}

/** Errors for a trimmed text field with a length range; empty means "required". */
function lengthError(value: string, min: number, max: number): OnboardingFieldError | undefined {
  const text = value.trim();
  if (text === '') return { key: 'required' };
  if (text.length < min) return { key: 'minLength', values: { min } };
  if (text.length > max) return { key: 'maxLength', values: { max, count: text.length } };
  return undefined;
}

/** The error of a text field that may stay empty. */
function optionalLengthError(value: string, max: number): OnboardingFieldError | undefined {
  return value.trim() === '' ? undefined : lengthError(value, 0, max);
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

/** The contrast shown to the creator, rounded down so a failing colour never reads as 4.50:1. */
export function shownContrast(color: string): number {
  return Math.floor(contrastWithWhite(color) * 100) / 100;
}

export function brandErrors(values: BrandValues): Errors<'color'> {
  const color = values.color.trim();
  if (color === '') return { color: { key: 'required' } };
  if (!isHexColor(color)) return { color: { key: 'colorFormat' } };
  return contrastWithWhite(color) < MIN_BRAND_CONTRAST
    ? { color: { key: 'colorContrast', values: { ratio: shownContrast(color) } } }
    : {};
}

/**
 * The settings screen checks what onboarding does; the pages module checks the theme. A platform that never chose a
 * colour (`colorSaved` false) may still go without one: its pages then have the theme's own.
 */
export function brandSettingsErrors(
  values: BrandSettingsValues,
  colorSaved = true,
): BrandSettingsErrors {
  return only({
    name: nameError(values.name),
    color: !colorSaved && values.color.trim() === '' ? undefined : brandErrors(values).color,
    locale: LOCALES.some((locale) => locale === values.locale)
      ? undefined
      : { key: 'chooseLocale' },
    headline: optionalLengthError(values.headline, CATALOGUE_HEADLINE_MAX_LENGTH),
    tagline: optionalLengthError(values.tagline, CATALOGUE_TAGLINE_MAX_LENGTH),
  });
}

function taxIdError(taxId: string): OnboardingFieldError | undefined {
  if (taxId.trim() === '') return { key: 'required' };
  return isNip(taxId) ? undefined : { key: 'nip' };
}

function postalCodeError(postalCode: string): OnboardingFieldError | undefined {
  if (postalCode.trim() === '') return { key: 'required' };
  return POSTAL_CODE.test(postalCode.trim()) ? undefined : { key: 'postalCode' };
}

/** A private person (unregistered activity) has no NIP and no VAT choice; businesses need both. */
export function sellerErrors(
  values: SellerValues,
): Errors<'name' | 'taxId' | 'vatStatus' | 'street' | 'postalCode' | 'city'> {
  const business = values.kind !== 'private';
  return only({
    name: lengthError(values.name, SELLER_NAME_MIN_LENGTH, SELLER_NAME_MAX_LENGTH),
    taxId: business ? taxIdError(values.taxId) : undefined,
    vatStatus: business && !values.vatStatus ? { key: 'chooseVat' } : undefined,
    street: lengthError(values.street, STREET_MIN_LENGTH, STREET_MAX_LENGTH),
    postalCode: postalCodeError(values.postalCode),
    city: lengthError(values.city, CITY_MIN_LENGTH, CITY_MAX_LENGTH),
  });
}

/** What the invoice step sends; SELLER_SCHEMA validates it again on the server. */
export function sellerPayload(values: SellerValues): SellerInput {
  const address = { street: values.street, postalCode: values.postalCode, city: values.city };
  // The kind and the VAT status come from the module's own option lists; the server schema checks them.
  return (
    values.kind === 'private'
      ? { kind: 'private', name: values.name, ...address }
      : {
          kind: values.kind,
          name: values.name,
          taxId: values.taxId,
          vatStatus: values.vatStatus,
          ...address,
        }
  ) as SellerInput;
}

export function firstCourseErrors(values: FirstCourseValues): Errors<'title'> {
  return only({
    title: lengthError(values.title, COURSE_TITLE_MIN_LENGTH, COURSE_TITLE_MAX_LENGTH),
  });
}

/**
 * What the "Pierwszy kurs" step sends: the trimmed name and how the course starts, the template unless the creator
 * chose an empty course. FIRST_COURSE_SCHEMA validates it again on the server.
 */
export function firstCoursePayload(values: FirstCourseValues): FirstCourseInput {
  const start = FIRST_COURSE_STARTS.find((item) => item === values.start) ?? 'video';
  return { start, title: values.title.trim() };
}

/** A refused "Pierwszy kurs": the plan's course limit (a hosted edition, ADR 0018), or the generic notice. */
export type FirstCourseFailure =
  { failure: 'courseLimit'; used: number; limit: number } | { failure: 'unexpected' };

/**
 * What the step shows for what creating the course threw, read like the new course form's refusals
 * (`courseFailure`). Its name was checked before, and its address is picked for it, so any other refusal is
 * unexpected.
 */
export function firstCourseFailure(error: unknown): FirstCourseFailure {
  const failure = courseFailure(error);
  return failure.kind === 'limit'
    ? { failure: 'courseLimit', used: failure.used, limit: failure.limit }
    : { failure: 'unexpected' };
}

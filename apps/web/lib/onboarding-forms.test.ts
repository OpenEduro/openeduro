import { describe, expect, it } from 'vitest';
import { CourseError, FIRST_COURSE_SCHEMA } from '@openeduro/courses';
import { ABOUT_SCHEMA, SELLER_SCHEMA } from '@openeduro/organization';
import { UsageLimitReached } from '@openeduro/platform';
import {
  aboutErrors,
  aboutPayload,
  brandErrors,
  brandSettingsErrors,
  firstCourseErrors,
  firstCourseFailure,
  firstCoursePayload,
  sellerErrors,
  sellerPayload,
  localeErrors,
  platformErrors,
  platformFailure,
} from './onboarding-forms';

const ABOUT = { role: 'coach', roleOther: '', offers: ['courses'], origin: 'new' };

describe('aboutErrors (step "O Tobie")', () => {
  it('accepts a role and at least one offer', () => {
    expect(aboutErrors(ABOUT)).toEqual({});
  });

  it('asks for at least one offer and for the role in own words when it is "other"', () => {
    expect(aboutErrors({ ...ABOUT, role: 'other', offers: [] })).toEqual({
      roleOther: { key: 'required' },
      offers: { key: 'offers' },
    });
    expect(aboutErrors({ ...ABOUT, role: 'other', roleOther: 'A' })).toEqual({
      roleOther: { key: 'minLength', values: { min: 2 } },
    });
    expect(aboutErrors({ ...ABOUT, role: 'other', roleOther: 'x'.repeat(61) })).toEqual({
      roleOther: { key: 'maxLength', values: { max: 60, count: 61 } },
    });
  });
});

describe('platformErrors (step "Twoja platforma")', () => {
  it('accepts a name and an address', () => {
    expect(platformErrors({ name: 'Akademia Anny', address: 'akademia-anny' })).toEqual({});
  });

  it.each([
    [
      { name: '', address: '' },
      { name: { key: 'required' }, address: { key: 'required' } },
    ],
    [
      { name: 'A', address: 'ab' },
      { name: { key: 'minLength', values: { min: 2 } }, address: { key: 'addressFormat' } },
    ],
    [
      { name: 'x'.repeat(61), address: 'admin' },
      {
        name: { key: 'maxLength', values: { max: 60, count: 61 } },
        address: { key: 'addressTaken' },
      },
    ],
  ])('checks %j with the shared platform rules', (values, errors) => {
    expect(platformErrors(values)).toEqual(errors);
  });
});

describe('localeErrors (step "Język i waluta")', () => {
  it('asks to choose each setting', () => {
    expect(localeErrors({ locale: '', currency: '', timeZone: '' })).toEqual({
      locale: { key: 'chooseLocale' },
      currency: { key: 'chooseCurrency' },
      timeZone: { key: 'chooseTimeZone' },
    });
    expect(localeErrors({ locale: 'pl', currency: 'PLN', timeZone: 'Europe/Warsaw' })).toEqual({});
  });
});

describe('platformFailure (answers when the platform is saved)', () => {
  it.each([
    ['PLATFORM_NAME_LENGTH', { field: 'name', error: { key: 'nameLength' } }],
    ['PLATFORM_NAME_CHARACTERS', { field: 'name', error: { key: 'nameCharacters' } }],
    ['PLATFORM_ADDRESS_FORMAT', { field: 'address', error: { key: 'addressFormat' } }],
    ['PLATFORM_ADDRESS_RESERVED', { field: 'address', error: { key: 'addressTaken' } }],
    ['ORGANIZATION_ALREADY_EXISTS', { field: 'address', error: { key: 'addressTaken' } }],
    ['ORGANIZATION_SLUG_ALREADY_TAKEN', { field: 'address', error: { key: 'addressTaken' } }],
    ['YOU_ARE_NOT_ALLOWED_TO_CREATE_A_NEW_ORGANIZATION', 'blocked'],
    ['SOMETHING_ELSE', 'unexpected'],
  ])('maps %s', (code, result) => {
    expect(platformFailure(code)).toEqual(result);
  });
});

describe('platform name characters', () => {
  it('refuses control and direction-override characters', () => {
    expect(platformErrors({ name: 'Akademia\u202Eynna', address: 'akademia' })).toEqual({
      name: { key: 'nameCharacters' },
    });
  });
});

describe('aboutPayload (what the platform step sends about the creator)', () => {
  const values = { ...ABOUT, role: 'other', roleOther: 'Fizjoterapeutka' };

  it('sends nothing unless the step was answered and not skipped (review fix)', () => {
    expect(aboutPayload({ values, answered: false, skipped: false })).toBeNull();
    expect(aboutPayload({ values, answered: true, skipped: true })).toBeNull();
  });

  it('sends the answers, with the own-words role only for "other"', () => {
    expect(aboutPayload({ values, answered: true, skipped: false })).toEqual({
      role: 'other',
      roleOther: 'Fizjoterapeutka',
      offers: ['courses'],
      origin: 'new',
    });
    expect(
      aboutPayload({ values: { ...values, role: 'coach' }, answered: true, skipped: false }),
    ).toEqual({ role: 'coach', offers: ['courses'], origin: 'new' });
  });

  it.each([
    ABOUT,
    { ...ABOUT, offers: [] },
    { ...ABOUT, role: 'other', roleOther: '' },
    { ...ABOUT, role: 'other', roleOther: ' a ' },
    { ...ABOUT, role: 'other', roleOther: '  Ab  ' },
    { ...ABOUT, role: 'other', roleOther: 'x'.repeat(61) },
  ])('agrees with the server schema on %j', (about) => {
    const payload = aboutPayload({ values: about, answered: true, skipped: false });

    expect(ABOUT_SCHEMA.safeParse(payload).success).toBe(
      Object.keys(aboutErrors(about)).length === 0,
    );
  });
});

describe('brandErrors (step "Marka")', () => {
  it('accepts a dark enough #RRGGBB colour', () => {
    expect(brandErrors({ color: '#0F766E' })).toEqual({});
  });

  it('asks for the format, then for enough contrast with white text', () => {
    expect(brandErrors({ color: '' })).toEqual({ color: { key: 'required' } });
    expect(brandErrors({ color: 'red' })).toEqual({ color: { key: 'colorFormat' } });
    expect(brandErrors({ color: '#FFFF00' })).toEqual({
      color: { key: 'colorContrast', values: { ratio: 1.07 } },
    });
  });
});

const BUSINESS = {
  kind: 'sole_trader',
  name: 'Anna Kowalska Szkolenia',
  taxId: '123-456-32-18',
  vatStatus: 'exempt',
  street: 'ul. Kwiatowa 5',
  postalCode: '00-001',
  city: 'Warszawa',
};

describe('brandSettingsErrors (settings screen "Marka i wygląd")', () => {
  const valid = {
    name: 'Akademia Anny',
    color: '#0F766E',
    theme: 'default',
    locale: 'pl',
    headline: '',
    tagline: '',
  };

  it('accepts a complete form', () => {
    expect(brandSettingsErrors(valid)).toEqual({});
  });

  it('checks the name, the colour and the language as onboarding does', () => {
    expect(brandSettingsErrors({ ...valid, name: ' A ' })).toEqual({
      name: { key: 'minLength', values: { min: 2 } },
    });
    expect(brandSettingsErrors({ ...valid, name: '', color: 'red', locale: '' })).toEqual({
      name: { key: 'required' },
      color: { key: 'colorFormat' },
      locale: { key: 'chooseLocale' },
    });
    expect(brandSettingsErrors({ ...valid, color: '#FFFF00' })).toHaveProperty(
      'color.key',
      'colorContrast',
    );
  });

  it('takes no colour from a platform that never chose one, but no removal of a chosen one', () => {
    expect(brandSettingsErrors({ ...valid, color: '' }, false)).toEqual({});
    expect(brandSettingsErrors({ ...valid, color: '' }, true)).toEqual({
      color: { key: 'required' },
    });
    expect(brandSettingsErrors({ ...valid, color: 'red' }, false)).toEqual({
      color: { key: 'colorFormat' },
    });
  });

  it("limits the catalogue's optional texts", () => {
    expect(
      brandSettingsErrors({
        ...valid,
        headline: ` ${'a'.repeat(100)} `,
        tagline: 'a'.repeat(160),
      }),
    ).toEqual({});
    expect(
      brandSettingsErrors({ ...valid, headline: 'a'.repeat(101), tagline: 'a'.repeat(161) }),
    ).toEqual({
      headline: { key: 'maxLength', values: { max: 100, count: 101 } },
      tagline: { key: 'maxLength', values: { max: 160, count: 161 } },
    });
  });

  it('refuses a language the app does not ship', () => {
    expect(brandSettingsErrors({ ...valid, locale: 'de' })).toEqual({
      locale: { key: 'chooseLocale' },
    });
  });
});

describe('sellerErrors (step "Dane do faktur")', () => {
  it('accepts a sole trader and a private person without a NIP', () => {
    expect(sellerErrors(BUSINESS)).toEqual({});
    expect(sellerErrors({ ...BUSINESS, kind: 'private', taxId: '', vatStatus: '' })).toEqual({});
  });

  it('checks every field, the NIP check digit and the postal code', () => {
    expect(
      sellerErrors({
        ...BUSINESS,
        name: '',
        taxId: '',
        vatStatus: '',
        street: '',
        postalCode: '',
        city: '',
      }),
    ).toEqual({
      name: { key: 'required' },
      taxId: { key: 'required' },
      vatStatus: { key: 'chooseVat' },
      street: { key: 'required' },
      postalCode: { key: 'required' },
      city: { key: 'required' },
    });
    expect(sellerErrors({ ...BUSINESS, taxId: '1234563217', postalCode: '00001' })).toEqual({
      taxId: { key: 'nip' },
      postalCode: { key: 'postalCode' },
    });
  });
});

describe('sellerPayload (what the invoice step sends)', () => {
  it('leaves the NIP and the VAT status out for a private person', () => {
    expect(sellerPayload({ ...BUSINESS, kind: 'private' })).toEqual({
      kind: 'private',
      name: 'Anna Kowalska Szkolenia',
      street: 'ul. Kwiatowa 5',
      postalCode: '00-001',
      city: 'Warszawa',
    });
  });

  it.each([
    BUSINESS,
    { ...BUSINESS, kind: 'company', vatStatus: 'active' },
    { ...BUSINESS, kind: 'private', taxId: '', vatStatus: '' },
    { ...BUSINESS, taxId: '1234563217' },
    { ...BUSINESS, postalCode: '00 001' },
    { ...BUSINESS, name: ' A ' },
    { ...BUSINESS, street: 'ul' },
  ])('agrees with the server schema on %j', (seller) => {
    expect(SELLER_SCHEMA.safeParse(sellerPayload(seller)).success).toBe(
      Object.keys(sellerErrors(seller)).length === 0,
    );
  });
});

describe('the "Pierwszy kurs" step (PLAN 2.3c, ADR 0014)', () => {
  it('accepts a name of 3 to 120 characters for either start', () => {
    expect(firstCourseErrors({ start: 'video', title: 'Asertywna komunikacja' })).toEqual({});
    expect(firstCourseErrors({ start: 'empty', title: '  Abc  ' })).toEqual({});
  });

  it('asks for the name, at least 3 and at most 120 characters', () => {
    expect(firstCourseErrors({ start: 'video', title: '   ' })).toEqual({
      title: { key: 'required' },
    });
    expect(firstCourseErrors({ start: 'video', title: 'Ab' })).toEqual({
      title: { key: 'minLength', values: { min: 3 } },
    });
    expect(firstCourseErrors({ start: 'empty', title: 'x'.repeat(121) })).toEqual({
      title: { key: 'maxLength', values: { max: 120, count: 121 } },
    });
  });

  it('sends the trimmed name and a start the courses module accepts', () => {
    const video = firstCoursePayload({ start: 'video', title: ' Mój kurs ' });
    expect(video).toEqual({ start: 'video', title: 'Mój kurs' });
    expect(FIRST_COURSE_SCHEMA.safeParse(video).success).toBe(true);
    expect(firstCoursePayload({ start: 'empty', title: 'Mój kurs' })).toEqual({
      start: 'empty',
      title: 'Mój kurs',
    });
    // Anything else the client sent starts the template, the step's default.
    expect(firstCoursePayload({ start: 'copy', title: 'Mój kurs' }).start).toBe('video');
  });

  it('shows the plan’s course limit with its numbers, and any other refusal as the generic notice', () => {
    expect(firstCourseFailure(new UsageLimitReached({ kind: 'course', amount: 1 }, 3, 3))).toEqual({
      failure: 'courseLimit',
      used: 3,
      limit: 3,
    });
    expect(firstCourseFailure(new CourseError('slug-taken'))).toEqual({ failure: 'unexpected' });
    expect(firstCourseFailure(new Error('connection lost'))).toEqual({ failure: 'unexpected' });
  });
});

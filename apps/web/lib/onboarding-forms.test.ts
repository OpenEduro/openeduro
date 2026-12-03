import { describe, expect, it } from 'vitest';
import { ABOUT_SCHEMA } from '@openeduro/organization';
import {
  aboutErrors,
  aboutPayload,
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

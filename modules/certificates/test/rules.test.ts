import { describe, expect, it } from 'vitest';
import {
  CERTIFICATE_NUMBER,
  PREFIX,
  addMonths,
  certificateNumber,
  certificateStatus,
  initialsOf,
  needsFullName,
  normalizeNumber,
  suggestedPrefix,
} from '../src/rules';

describe('numbers', () => {
  it.each([
    ['Pewność siebie w pracy', 'PSP'],
    ['Mini-kurs: 5 dni nawyków', 'MKDN'],
    ['Żeglarstwo', 'ZEG'],
    ['A b', 'AB'],
    ['X', 'CERT'],
    ['你好', 'CERT'],
  ])('suggests a prefix for %s', (title, prefix) => {
    expect(suggestedPrefix(title)).toBe(prefix);
    expect(prefix).toMatch(PREFIX);
  });

  it('pads the number and reads it back however it was typed', () => {
    const number = certificateNumber('PSP', '2027', 187);
    expect(number).toBe('PSP-2027-000187');
    expect(normalizeNumber(' psp – 2027 – 000187 ')).toBe(number);
    expect(number).toMatch(CERTIFICATE_NUMBER);
    expect(certificateNumber('A-1', '2027', 1_234_567)).toMatch(CERTIFICATE_NUMBER);
  });

  it.each(['A', '-AB', 'AB-', 'ABCDEFGHIJKLM', 'psp', 'A B', 'ŻAB'])(
    'refuses the prefix %s',
    (prefix) => {
      expect(prefix).not.toMatch(PREFIX);
    },
  );
});

describe('validity', () => {
  it('adds months without running past the end of a month', () => {
    expect(addMonths('2027-01-31', 1)).toBe('2027-02-28');
    expect(addMonths('2027-11-15', 3)).toBe('2028-02-15');
    expect(addMonths('2028-02-29', 12)).toBe('2029-02-28');
  });

  it('lasts through its last day, and a revoked one stays revoked', () => {
    const until = { revokedAt: null, expiresOn: '2027-03-01' };
    expect(certificateStatus(until, '2027-03-01')).toBe('valid');
    expect(certificateStatus(until, '2027-03-02')).toBe('expired');
    expect(
      certificateStatus({ revokedAt: new Date(), expiresOn: '2027-03-01' }, '2028-01-01'),
    ).toBe('revoked');
    expect(certificateStatus({ revokedAt: null, expiresOn: null }, '2099-01-01')).toBe('valid');
  });
});

describe('names', () => {
  it('asks for a whole name when the account has none', () => {
    expect(needsFullName('ola.nowak', 'ola.nowak@example.com')).toBe(true);
    expect(needsFullName('Ola', 'ola.nowak@example.com')).toBe(true);
    expect(needsFullName('Ola Nowak', 'ola.nowak@example.com')).toBe(false);
  });

  it('shows initials only', () => {
    expect(initialsOf('Marta Wiśniewska')).toBe('M. W.');
    expect(initialsOf('żaneta nowak-kowalska')).toBe('Ż. N. K.');
  });
});

import { StudentAccessError } from '@openeduro/app';
import { StudentError } from '@openeduro/students';
import { parseStudentCsv } from '@openeduro/students/rules';
import { describe, expect, it } from 'vitest';
import {
  addPersonErrors,
  notesErrors,
  parseTarget,
  peopleCsvHref,
  peopleCsvLines,
  peopleListHref,
  peopleListParams,
  personFailure,
  readStudentFile,
  refusedCsv,
  targetValue,
} from './people';

const ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';

describe("the list's address", () => {
  it('reads and writes the tab, the search and the page, ignoring what it does not know', () => {
    expect(peopleListParams({ tab: 'active', q: ' ola ', page: '3' })).toEqual({
      tab: 'active',
      query: 'ola',
      page: 3,
    });
    expect(peopleListParams({ tab: 'late', page: '-1' })).toEqual({
      tab: 'all',
      query: '',
      page: 1,
    });
    const state = { tab: 'inactive', query: 'a&b', page: 2 } as const;
    expect(peopleListHref(state)).toBe('/admin/students?tab=inactive&q=a%26b&page=2');
    expect(peopleCsvHref(state)).toBe('/admin/students/csv?tab=inactive&q=a%26b');
  });
});

describe('the forms', () => {
  const values = {
    name: 'Ola Lis',
    email: 'ola@example.com',
    target: '',
    tags: 'vip, żółty',
    notify: true,
    consent: true,
  };

  it('names what is wrong under each field', () => {
    expect(addPersonErrors(values)).toEqual({});
    expect(
      addPersonErrors({ ...values, name: ' ', email: '', tags: 'zły tag', consent: false }),
    ).toEqual({ name: 'required', email: 'required', tags: 'tags', consent: 'consent' });
    expect(addPersonErrors({ ...values, name: 'X', email: 'nie-email' })).toEqual({
      name: 'nameLength',
      email: 'email',
    });
    const many = Array.from({ length: 21 }, (_, index) => `t${index}`).join(',');
    expect(notesErrors({ tags: many, note: 'a'.repeat(1001) })).toEqual({
      tags: 'tooManyTags',
      note: 'noteLength',
    });
    expect(notesErrors({ tags: '', note: 'a'.repeat(1000) })).toEqual({});
  });

  it('reads the chosen item, or none', () => {
    expect(parseTarget(targetValue({ kind: 'course', id: ID }))).toEqual({
      kind: 'course',
      refId: ID,
    });
    for (const value of ['', 'page:x', `course:${ID}x`, 'course:']) {
      expect(parseTarget(value)).toBeNull();
    }
  });

  it('shows a refusal under its field or as a notice', () => {
    expect(personFailure(new StudentAccessError('already-student'))).toEqual({
      field: 'email',
      error: 'alreadyStudent',
    });
    expect(personFailure(new StudentAccessError('has-access'))).toEqual({
      field: 'target',
      error: 'hasAccess',
    });
    expect(personFailure(new StudentAccessError('not-revocable'))).toEqual({
      notice: 'notRevocable',
    });
    expect(personFailure(new StudentError('import-running'))).toEqual({ notice: 'importRunning' });
    expect(personFailure(new Error('x'))).toEqual({ notice: 'unexpected' });
  });
});

describe('files', () => {
  it('refuses a file over 500 KB before reading it', async () => {
    expect(await readStudentFile(new Blob(['a'.repeat(500 * 1024 + 1)]))).toEqual({
      error: 'too-large',
    });
    expect(await readStudentFile(new Blob(['email\na@example.com']))).toMatchObject({
      rows: [{ email: 'a@example.com' }],
    });
  });

  it('writes the list with days of the platform and money per currency, formulas as text', () => {
    const csv = peopleCsvLines(
      [
        {
          name: '=Ola',
          email: 'ola@example.com',
          items: 2,
          spent: [
            { currency: 'EUR', amount: 2_000 },
            { currency: 'PLN', amount: 9_950 },
          ],
          tags: ['vip', 'lato'],
          joinedAt: new Date('2026-12-24T23:30:00Z'),
          lastSeen: null,
          active: false,
          marketingSince: new Date('2026-12-26T12:00:00Z'),
        },
      ],
      (active) => (active ? 'Aktywny' : 'Nieaktywny'),
      'Europe/Warsaw',
    );
    expect(csv).toBe(
      `'=Ola,ola@example.com,2,20.00 EUR + 99.50 PLN,"vip, lato",2026-12-25,,Nieaktywny,2026-12-26\r\n`,
    );
  });

  it('writes refused rows that can be imported again', () => {
    const row = { email: 'ola@example.com', name: 'Ola Lis', tags: ['vip', 'lato'] };
    const csv = refusedCsv(
      [{ ...row, line: 7, reason: 'Brak miejsc' }],
      ['E-mail', 'Imię i nazwisko', 'Tagi', 'Powód', 'Wiersz'],
    );
    expect(parseStudentCsv(csv)).toEqual({ rows: [{ ...row, line: 2 }], problems: [] });
  });
});

import { EnrolmentError } from '@openeduro/enrolments';
import { describe, expect, it } from 'vitest';
import { calendarDay, endOfDay, previousDay } from './calendar';
import { csvCell, csvRow } from './csv';
import {
  accessLabel,
  activityLabel,
  addStudentErrors,
  isStudentEmail,
  pageButtons,
  pageRange,
  studentFailure,
  studentFilter,
  type AddStudentValues,
} from './student-forms';

const VALID: AddStudentValues = {
  email: 'tomasz@example.com',
  access: 'lifetime',
  date: '',
  welcome: true,
};
const TODAY = '2026-12-04';

describe('addStudentErrors (mockup CourseStudents, "Dodaj kursanta do kursu")', () => {
  it('accepts an address with access without an end', () => {
    expect(addStudentErrors(VALID, TODAY)).toEqual({});
    expect(addStudentErrors({ ...VALID, email: '  Tomasz@Example.com ' }, TODAY)).toEqual({});
  });

  it('needs one valid address', () => {
    expect(addStudentErrors({ ...VALID, email: ' ' }, TODAY)).toEqual({
      email: { key: 'required' },
    });
    for (const email of ['tomasz', 'tomasz@', 'a@b.c', 'a@example.com, b@example.com']) {
      expect(addStudentErrors({ ...VALID, email }, TODAY)).toEqual({ email: { key: 'email' } });
    }
  });

  it('needs a real date after today for access until a date', () => {
    const until = { ...VALID, access: 'until' as const };
    expect(addStudentErrors(until, TODAY)).toEqual({ date: { key: 'chooseDate' } });
    expect(addStudentErrors({ ...until, date: '2027-02-30' }, TODAY)).toEqual({
      date: { key: 'date' },
    });
    expect(addStudentErrors({ ...until, date: TODAY }, TODAY)).toEqual({
      date: { key: 'futureDate' },
    });
    expect(addStudentErrors({ ...until, date: '2026-12-05' }, TODAY)).toEqual({});
    // The date only counts when it is chosen.
    expect(addStudentErrors({ ...VALID, date: '2020-01-01' }, TODAY)).toEqual({});
  });

  it('tells apart the auth module’s valid addresses', () => {
    expect(isStudentEmail('anna@domena.pl')).toBe(true);
    expect(isStudentEmail('anna@domena')).toBe(false);
  });
});

describe('studentFailure (refusals of the enrolments module)', () => {
  it('puts a person who already has the course under the address', () => {
    expect(studentFailure(new EnrolmentError('already-enrolled'))).toEqual({
      kind: 'fields',
      fields: { email: { key: 'alreadyEnrolled' } },
    });
    expect(studentFailure(new EnrolmentError('invalid-access'))).toEqual({
      kind: 'fields',
      fields: { date: { key: 'futureDate' } },
    });
  });

  it('shows a full course and anything else above the dialog', () => {
    expect(studentFailure(new EnrolmentError('course-full'))).toEqual({
      kind: 'notice',
      notice: 'courseFull',
    });
    expect(studentFailure(new EnrolmentError('not-found'))).toEqual({
      kind: 'notice',
      notice: 'notFound',
    });
    expect(studentFailure(new Error('Not a valid email address'))).toEqual({
      kind: 'notice',
      notice: 'unexpected',
    });
  });
});

describe('the student list', () => {
  it('reads a known status from the address', () => {
    expect(studentFilter('completed')).toBe('completed');
    expect(studentFilter('everyone')).toBeUndefined();
    expect(studentFilter(undefined)).toBeUndefined();
  });

  it('shows every page button up to seven pages, else the ends and the neighbours', () => {
    expect(pageButtons(1, 1)).toEqual([1]);
    expect(pageButtons(3, 7)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(pageButtons(1, 20)).toEqual([1, 2, 'gap', 20]);
    expect(pageButtons(10, 20)).toEqual([1, 'gap', 9, 10, 11, 'gap', 20]);
    expect(pageButtons(19, 20)).toEqual([1, 'gap', 18, 19, 20]);
  });

  it('says which rows a page shows', () => {
    expect(pageRange(1, 8, 5)).toEqual({ from: 1, to: 5, total: 8 });
    expect(pageRange(2, 8, 5)).toEqual({ from: 6, to: 8, total: 8 });
    expect(pageRange(1, 0)).toEqual({ from: 0, to: 0, total: 0 });
  });

  it('labels the access', () => {
    const now = new Date('2026-12-04T12:00:00Z');
    const later = new Date('2027-03-31T21:59:59Z');
    const earlier = new Date('2026-11-30T22:59:59Z');
    expect(accessLabel(null, now)).toEqual({ kind: 'lifetime' });
    expect(accessLabel(later, now)).toEqual({ kind: 'until', at: later });
    expect(accessLabel(earlier, now)).toEqual({ kind: 'expired', at: earlier });
  });

  it('labels the last activity by the platform’s calendar', () => {
    const now = new Date('2026-12-04T10:00:00Z');
    const zone = 'Europe/Warsaw';
    expect(activityLabel(null, now, zone)).toEqual({ kind: 'none' });
    expect(activityLabel(new Date('2026-12-03T23:30:00Z'), now, zone)).toEqual({ kind: 'today' });
    expect(activityLabel(new Date('2026-12-03T08:00:00Z'), now, zone)).toEqual({
      kind: 'yesterday',
    });
    const older = new Date('2026-11-02T08:00:00Z');
    expect(activityLabel(older, now, zone)).toEqual({ kind: 'date', at: older, thisYear: true });
    const lastYear = new Date('2025-11-02T08:00:00Z');
    expect(activityLabel(lastYear, now, zone)).toEqual({
      kind: 'date',
      at: lastYear,
      thisYear: false,
    });
  });
});

describe('calendar days in a time zone', () => {
  it('reads the day where the platform is', () => {
    expect(calendarDay(new Date('2026-12-03T23:30:00Z'), 'Europe/Warsaw')).toBe('2026-12-04');
    expect(calendarDay(new Date('2026-12-03T23:30:00Z'), 'UTC')).toBe('2026-12-03');
    expect(previousDay('2027-01-01')).toBe('2026-12-31');
  });

  it('ends a day at its last moment in the zone, summer time included', () => {
    expect(endOfDay('2027-03-31', 'Europe/Warsaw').toISOString()).toBe('2027-03-31T21:59:59.999Z');
    expect(endOfDay('2026-12-31', 'Europe/Warsaw').toISOString()).toBe('2026-12-31T22:59:59.999Z');
    // The clocks go back on 25 October 2026 at 03:00 CEST.
    expect(endOfDay('2026-10-25', 'Europe/Warsaw').toISOString()).toBe('2026-10-25T22:59:59.999Z');
    expect(endOfDay('2027-03-28', 'Europe/Warsaw').toISOString()).toBe('2027-03-28T21:59:59.999Z');
    expect(endOfDay('2026-12-04', 'America/New_York').toISOString()).toBe(
      '2026-12-05T04:59:59.999Z',
    );
  });
});

describe('CSV cells', () => {
  it('quotes separators, quotes and line breaks', () => {
    expect(csvCell('Anna Kowalska')).toBe('Anna Kowalska');
    expect(csvCell('Kowalska, Anna')).toBe('"Kowalska, Anna"');
    expect(csvCell('„Anna” "A"')).toBe('"„Anna” ""A"""');
    expect(csvRow(['a', 'b\nc'])).toBe('a,"b\nc"\r\n');
  });

  it('keeps a spreadsheet from running a cell as a formula', () => {
    expect(csvCell('=HYPERLINK("http://x")')).toBe('"\'=HYPERLINK(""http://x"")"');
    expect(csvCell('+48 123')).toBe("'+48 123");
    expect(csvCell('-1')).toBe("'-1");
    expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    // Polish spreadsheets split on semicolons, whatever the file's separator is.
    expect(csvCell('a;=cmd()')).toBe('"a;\'=cmd()"');
    expect(csvCell('a;b')).toBe('"a;b"');
    expect(csvCell('\tx')).toBe("'\tx");
  });
});

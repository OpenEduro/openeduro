import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  INACTIVE_AFTER_DAYS,
  MONTH,
  STUDENTS_PAGE_SIZE_MAX,
  STUDENT_STATUSES,
  hasAccess,
  monthOf,
  studentStatus,
} from '../src/rules';
import { COURSE_STUDENTS_SCHEMA, ENROL_SCHEMA } from '../src/schemas';

const NOW = new Date('2026-12-04T12:00:00Z');
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000);
const fresh = { accessUntil: null, startedAt: null, completedAt: null, lastActivityAt: null };

describe('enrolment rules (mockup CourseStudents, PLAN 2.3)', () => {
  it('knows the statuses of the mockup and its 30 days of inactivity', () => {
    expect(STUDENT_STATUSES).toEqual([
      'not-started',
      'in-progress',
      'completed',
      'inactive',
      'expired',
    ]);
    expect(INACTIVE_AFTER_DAYS).toBe(30);
    expect(STUDENTS_PAGE_SIZE_MAX).toBe(100);
  });

  it.each([
    ['not started', fresh, 'not-started'],
    [
      'started recently',
      { ...fresh, startedAt: daysAgo(40), lastActivityAt: daysAgo(2) },
      'in-progress',
    ],
    [
      'started, active 30 days ago to the moment',
      { ...fresh, startedAt: daysAgo(40), lastActivityAt: daysAgo(30) },
      'in-progress',
    ],
    [
      'started, no activity for over 30 days',
      { ...fresh, startedAt: daysAgo(40), lastActivityAt: daysAgo(31) },
      'inactive',
    ],
    ['started long ago with no activity since', { ...fresh, startedAt: daysAgo(31) }, 'inactive'],
    [
      'completed',
      { ...fresh, startedAt: daysAgo(40), completedAt: daysAgo(35), lastActivityAt: daysAgo(35) },
      'completed',
    ],
    ['with access ending now', { ...fresh, accessUntil: NOW }, 'expired'],
    [
      'completed, with expired access',
      { ...fresh, startedAt: daysAgo(9), completedAt: daysAgo(8), accessUntil: daysAgo(1) },
      'expired',
    ],
    ['with access ending tomorrow', { ...fresh, accessUntil: daysAgo(-1) }, 'not-started'],
  ] as const)('calls a student %s "%s"', (_name, facts, status) => {
    expect(studentStatus(facts, NOW)).toBe(status);
  });

  it('gives access with no end, or an end still ahead', () => {
    expect(hasAccess(null, NOW)).toBe(true);
    expect(hasAccess(daysAgo(-1), NOW)).toBe(true);
    expect(hasAccess(NOW, NOW)).toBe(false);
    expect(hasAccess(daysAgo(1), NOW)).toBe(false);
  });

  it('counts activity per calendar month in UTC', () => {
    expect(monthOf(new Date('2026-12-31T23:30:00-02:00'))).toBe('2027-01');
    expect(monthOf(NOW)).toBe('2026-12');
    expect(MONTH.test('2026-12')).toBe(true);
    expect(MONTH.test('2026-13')).toBe(false);
    expect(MONTH.test('2026-1')).toBe(false);
  });
});

describe('enrolment schemas', () => {
  const enrol = {
    courseId: randomUUID(),
    userId: randomUUID(),
    accessUntil: null,
    welcome: true,
  };

  it('takes a student with or without an end of access', () => {
    expect(ENROL_SCHEMA.safeParse(enrol).success).toBe(true);
    expect(ENROL_SCHEMA.safeParse({ ...enrol, accessUntil: daysAgo(-30) }).success).toBe(true);
  });

  it.each([
    ['a user id that is no UUID', { userId: 'anna@example.com' }],
    ['an invalid date', { accessUntil: new Date(Number.NaN) }],
    ['a date as text', { accessUntil: '2027-01-01' }],
    ['no welcome choice', { welcome: undefined }],
  ])('refuses %s', (_name, change) => {
    expect(ENROL_SCHEMA.safeParse({ ...enrol, ...change }).success).toBe(false);
  });

  it('pages the list by sensible whole numbers, filters by user ids and status', () => {
    const list = (options: object) =>
      COURSE_STUDENTS_SCHEMA.safeParse({ page: 1, pageSize: 20, ...options }).success;

    expect(list({ userIds: [randomUUID()], status: 'inactive' })).toBe(true);
    expect(list({ page: 0 })).toBe(false);
    expect(list({ pageSize: 101 })).toBe(false);
    expect(list({ page: Number.NaN })).toBe(false);
    expect(list({ userIds: ['anna'] })).toBe(false);
    expect(list({ status: 'active' })).toBe(false);
  });
});

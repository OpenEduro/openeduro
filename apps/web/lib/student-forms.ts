// Browser-safe: the CourseStudents screen (PLAN 2.3a, mockup CourseStudents) imports this file for its dialog, list
// and labels. Messages live under `web.students`; these helpers only pick the key. The modules check everything
// again (`addStudentToCourse`, `courseStudents`).
import { isEmailAddress } from '@openeduro/auth/rules';
import { isCalendarDate } from '@openeduro/courses/rules';
import { STUDENT_STATUSES, type StudentStatus } from '@openeduro/enrolments/rules';
import { z } from 'zod';
import { calendarDay, previousDay } from './calendar';

// ---- "Dodaj kursanta do kursu" ---------------------------------------------------------------------------------

export const STUDENT_ACCESSES = ['lifetime', 'until'] as const;
export type StudentAccess = (typeof STUDENT_ACCESSES)[number];

export interface AddStudentValues {
  email: string;
  access: StudentAccess;
  /** The last day of access (`YYYY-MM-DD`, the platform's calendar) when `access` is `until`. */
  date: string;
  welcome: boolean;
}

export type StudentErrorKey =
  'required' | 'email' | 'chooseDate' | 'date' | 'futureDate' | 'alreadyEnrolled';

export interface StudentFieldError {
  key: StudentErrorKey;
}

export type StudentFieldErrors = Partial<Record<'email' | 'date', StudentFieldError>>;

/** One plain address, as the auth module accepts it for a new student (ADR 0028). */
export function isStudentEmail(value: string): boolean {
  const email = value.trim();
  return isEmailAddress(email) && z.email().safeParse(email.toLowerCase()).success;
}

/** The dialog's inline errors; `today` is the platform's calendar day: access must end after it (mockup rule). */
export function addStudentErrors(values: AddStudentValues, today: string): StudentFieldErrors {
  const errors: StudentFieldErrors = {};
  const email = values.email.trim();
  if (email === '') errors.email = { key: 'required' };
  else if (!isStudentEmail(email)) errors.email = { key: 'email' };
  if (values.access === 'until') {
    const date = values.date.trim();
    if (date === '') errors.date = { key: 'chooseDate' };
    else if (!isCalendarDate(date)) errors.date = { key: 'date' };
    else if (date <= today) errors.date = { key: 'futureDate' };
  }
  return errors;
}

export type StudentNotice = 'courseFull' | 'notFound' | 'unexpected';

/** How a refused addition is shown: under a field of the dialog, or as an alert above it. */
export type StudentFailure =
  { kind: 'fields'; fields: StudentFieldErrors } | { kind: 'notice'; notice: StudentNotice };

/** The refusal of the enrolments module (checked by name: this file cannot import the class), or anything else. */
export function studentFailure(error: unknown): StudentFailure {
  const code =
    error instanceof Error && error.name === 'EnrolmentError'
      ? (error as Error & { code?: unknown }).code
      : undefined;
  if (code === 'already-enrolled') {
    return { kind: 'fields', fields: { email: { key: 'alreadyEnrolled' } } };
  }
  if (code === 'invalid-access') return { kind: 'fields', fields: { date: { key: 'futureDate' } } };
  if (code === 'course-full') return { kind: 'notice', notice: 'courseFull' };
  if (code === 'not-found') return { kind: 'notice', notice: 'notFound' };
  return { kind: 'notice', notice: 'unexpected' };
}

// ---- The list --------------------------------------------------------------------------------------------------

export const STUDENTS_PAGE_SIZE = 20;

/** The status chips of the mockup ("W trakcie", "Ukończyli", "Nieaktywni") and "Dostęp wygasł". */
export const STUDENT_FILTERS = ['in-progress', 'completed', 'inactive', 'expired'] as const;

/** A status from the address (`?status=`), or none. */
export function studentFilter(value: string | undefined): StudentStatus | undefined {
  return STUDENT_STATUSES.find((status) => status === value);
}

/** The page buttons: all of them up to seven pages, else the ends and the pages around the current one. */
export function pageButtons(page: number, pageCount: number): (number | 'gap')[] {
  const ALL_UP_TO = 7;
  if (pageCount <= ALL_UP_TO) return Array.from({ length: pageCount }, (_, index) => index + 1);
  const shown = new Set([1, page - 1, page, page + 1, pageCount]);
  const pages = [...shown].filter((each) => each >= 1 && each <= pageCount).sort((a, b) => a - b);
  return pages.flatMap((each, index) => {
    const before = pages[index - 1];
    return before !== undefined && each - before > 1 ? (['gap', each] as const) : [each];
  });
}

/** "1–20 z 186": the rows shown on `page`. */
export function pageRange(
  page: number,
  total: number,
  pageSize = STUDENTS_PAGE_SIZE,
): { from: number; to: number; total: number } {
  if (total === 0) return { from: 0, to: 0, total };
  const from = (page - 1) * pageSize + 1;
  return { from, to: Math.min(page * pageSize, total), total };
}

export type AccessLabel =
  { kind: 'lifetime' } | { kind: 'until'; at: Date } | { kind: 'expired'; at: Date };

/** "bez limitu", "do 31.03.2027" or "wygasł 30.11". */
export function accessLabel(accessUntil: Date | null, now: Date): AccessLabel {
  if (accessUntil === null) return { kind: 'lifetime' };
  return accessUntil > now
    ? { kind: 'until', at: accessUntil }
    : { kind: 'expired', at: accessUntil };
}

export type ActivityLabel =
  | { kind: 'none' }
  | { kind: 'today' }
  | { kind: 'yesterday' }
  | { kind: 'date'; at: Date; thisYear: boolean };

/** "dziś", "wczoraj", a date or "—", by the platform's calendar. */
export function activityLabel(last: Date | null, now: Date, timeZone: string): ActivityLabel {
  if (last === null) return { kind: 'none' };
  const day = calendarDay(last, timeZone);
  const today = calendarDay(now, timeZone);
  if (day === today) return { kind: 'today' };
  if (day === previousDay(today)) return { kind: 'yesterday' };
  return { kind: 'date', at: last, thisYear: day.slice(0, 4) === today.slice(0, 4) };
}

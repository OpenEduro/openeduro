// Rules of the enrolment screens (mockup CourseStudents; PLAN 2.3). Browsers load this file through
// `@openeduro/enrolments/rules`, so it stays free of server-only imports.

/** How a student got a course: added by hand by the creator, or (Phase 3) bought. */
export const ENROLMENT_SOURCES = ['manual', 'purchase'] as const;
export type EnrolmentSource = (typeof ENROLMENT_SOURCES)[number];

/**
 * Where a student stands in a course (mockup CourseStudents): "Nie rozpoczął", "W trakcie", "Ukończył",
 * "Nieaktywny 30 dni" and "Dostęp wygasł".
 */
export const STUDENT_STATUSES = [
  'not-started',
  'in-progress',
  'completed',
  'inactive',
  'expired',
] as const;
export type StudentStatus = (typeof STUDENT_STATUSES)[number];

/** A student who started and shows no activity for longer than this is inactive. */
export const INACTIVE_AFTER_DAYS = 30;

/** Most students on one page of a course's list. */
export const STUDENTS_PAGE_SIZE_MAX = 100;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Activity before this moment is older than {@link INACTIVE_AFTER_DAYS}. */
export function inactiveBefore(now: Date): Date {
  return new Date(now.getTime() - INACTIVE_AFTER_DAYS * DAY_MS);
}

/** Whether access lasts at `now`: it has no end, or its end is still ahead. */
export function hasAccess(accessUntil: Date | null, now: Date): boolean {
  return accessUntil === null || accessUntil > now;
}

/** What a student's status is derived from. */
export interface StudentFacts {
  accessUntil: Date | null;
  startedAt: Date | null;
  completedAt: Date | null;
  lastActivityAt: Date | null;
}

/**
 * A student's status at `now`: expired access comes first, then completion; a started student is inactive when
 * the last activity (or the start, with none since) is older than {@link INACTIVE_AFTER_DAYS}.
 */
export function studentStatus(facts: StudentFacts, now: Date): StudentStatus {
  if (!hasAccess(facts.accessUntil, now)) return 'expired';
  if (facts.completedAt) return 'completed';
  if (!facts.startedAt) return 'not-started';
  const last = facts.lastActivityAt ?? facts.startedAt;
  return last < inactiveBefore(now) ? 'inactive' : 'in-progress';
}

/** A calendar month, `YYYY-MM`: the period of monthly active students (ADR 0018). */
export const MONTH = /^\d{4}-(?:0[1-9]|1[0-2])$/;

/** The UTC calendar month of `date`. */
export function monthOf(date: Date): string {
  return date.toISOString().slice(0, 7);
}

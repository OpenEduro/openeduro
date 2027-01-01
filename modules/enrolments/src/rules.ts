// Rules of the enrolment screens (mockup CourseStudents; PLAN 2.3). Browsers load this file through
// `@openeduro/enrolments/rules`, so it stays free of server-only imports.

/**
 * How a student got a course: added by hand by the creator, bought, or opened to try until a date (ADR 0053). A trial
 * opens the lessons like any access, but the student does not count as having the course.
 */
export const ENROLMENT_SOURCES = ['manual', 'purchase', 'trial'] as const;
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

/** Most seconds one heartbeat of the player may add: it reports about every 15 seconds. */
export const HEARTBEAT_MAX_SECONDS = 30;

/**
 * A heartbeat this soon after the lesson's last saved one is answered without saving anything: hammered calls cost no
 * write, and the time is counted by the next saved report (its allowance runs from the last saved one).
 */
export const HEARTBEAT_MIN_SECONDS = 5;

/** Students often watch at 1.5x or 2x: a heartbeat may count up to this many seconds of video per second passed. */
export const MAX_PLAYBACK_RATE = 2;

/**
 * How much a heartbeat may count beyond that (network delays), at most as much again as the time that passed: reports
 * sent in a burst count next to nothing.
 */
export const HEARTBEAT_SLACK_SECONDS = 5;

/** The longest video the video module takes (72 hours, its VIDEO_MAX_SECONDS); also keeps seconds within `int`. */
export const VIDEO_SECONDS_MAX = 72 * 60 * 60;

/**
 * The seconds a heartbeat counts: what it reports (0–{@link HEARTBEAT_MAX_SECONDS}), never more than the time since
 * the previous report of the lesson at {@link MAX_PLAYBACK_RATE}, plus a little slack. The first report of a lesson
 * (`elapsedSeconds` null) counts what it reports.
 */
export function countedSeconds(deltaSeconds: number, elapsedSeconds: number | null): number {
  const reported = Math.min(Math.max(deltaSeconds, 0), HEARTBEAT_MAX_SECONDS);
  if (elapsedSeconds === null) return Math.round(reported);
  const elapsed = Math.max(elapsedSeconds, 0);
  const allowed = elapsed * MAX_PLAYBACK_RATE + Math.min(HEARTBEAT_SLACK_SECONDS, elapsed);
  return Math.round(Math.min(reported, allowed));
}

/** A lesson completed by watching completes once this share of its video was watched. */
export const WATCH_COMPLETION_RATIO = 0.9;

/** `part` of `whole` in whole percent, rounded down: 100 only once all of it is done; 0 of nothing. */
export function percentOf(part: number, whole: number): number {
  if (whole <= 0) return 0;
  // Whole numbers first: 29 / 100 * 100 is 28.999… in floating point.
  return Math.min(100, Math.floor((part * 100) / whole));
}

/** Whether `Intl` knows the time zone, e.g. `Europe/Warsaw`. */
export function isTimeZone(value: string): boolean {
  try {
    return Boolean(
      new Intl.DateTimeFormat('en-US', { timeZone: value }).resolvedOptions().timeZone,
    );
  } catch {
    return false;
  }
}

/** The calendar date (`YYYY-MM-DD`) of `date` in `timeZone`. */
export function calendarDateIn(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((each) => each.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

/** The calendar date `days` after `day` (`YYYY-MM-DD`): calendar days, whatever the clocks do. */
export function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** What decides when a lesson opens for one student (mockups ModuleEditor and LessonEditor). */
export interface LessonRelease {
  enrolledAt: Date;
  moduleReleaseAfterDays: number | null;
  lessonReleaseAfterDays: number | null;
  /** `YYYY-MM-DD` in the platform's time zone. */
  lessonReleaseOn: string | null;
  /** The platform's time zone. */
  timeZone: string;
}

/**
 * The calendar date (`YYYY-MM-DD` in the platform's time zone) a lesson opens for a student, or null when it is open
 * from the start. Days count from the enrolment's date in the platform's time zone; the latest of the module's days,
 * the lesson's days and the lesson's date wins.
 */
export function lessonOpensOn({
  enrolledAt,
  moduleReleaseAfterDays,
  lessonReleaseAfterDays,
  lessonReleaseOn,
  timeZone,
}: LessonRelease): string | null {
  const enrolledOn = calendarDateIn(enrolledAt, timeZone);
  const dates = [
    moduleReleaseAfterDays === null ? null : addDays(enrolledOn, moduleReleaseAfterDays),
    lessonReleaseAfterDays === null ? null : addDays(enrolledOn, lessonReleaseAfterDays),
    lessonReleaseOn,
  ].filter((date): date is string => date !== null);
  // `YYYY-MM-DD` sorts as text.
  return dates.length === 0
    ? null
    : dates.reduce((latest, date) => (date > latest ? date : latest));
}

/** Whether a lesson that opens on `opensOn` (null: from the start) is open at `now`, from midnight in `timeZone`. */
export function isOpenOn(opensOn: string | null, now: Date, timeZone: string): boolean {
  return opensOn === null || calendarDateIn(now, timeZone) >= opensOn;
}

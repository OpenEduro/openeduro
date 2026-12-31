// Browser-safe: the student area's course, lesson and comment screens (PLAN 2.3b; mockups StudentHome, StudentCourse,
// Lesson and their mobile versions) import this file. Messages live under `web.learn`; these helpers only pick the
// key or the numbers. The modules decide access, progress and the comments' rules again on the server.
import type { CourseDetail, LessonSummary } from '@openeduro/courses';
import { COMMENT_MAX, COMMENT_MIN } from '@openeduro/comments/rules';
import type { CourseProgress, LessonProgressSummary } from '@openeduro/enrolments';
import { calendarDay, previousDay } from './calendar';

/** The title of the student's home, which takes the focus when the last message there goes. */
export const HOME_TITLE_ID = 'student-home-title';

// ---- People --------------------------------------------------------------------------------------------------------

/** Roles of the people who run a platform: they preview every course and moderate comments (ADR 0029). */
const MANAGER_ROLES = ['owner', 'admin'];

/** Whether a member's role (Better Auth keeps several as `owner,admin`) is one of the platform's managers. */
export function isManagerRole(role: string | null): boolean {
  return (role ?? '').split(',').some((each) => MANAGER_ROLES.includes(each.trim()));
}

/** "TK" for "Tomasz Kamiński": the first letters of the first two words. */
export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => (Array.from(part)[0] ?? '').toUpperCase())
    .join('');
}

// ---- Sign-in -------------------------------------------------------------------------------------------------------

/** The student area's home (ADR 0028). */
export const LEARN_HOME = '/learn';

const SAME_ORIGIN = 'http://openeduro.invalid';

/**
 * Where the student login sends someone afterwards: a page of the student area they came from (e.g. a lesson the
 * creator previews), else the home. Only `/learn/...` paths count once resolved the way the browser will, so a link
 * cannot send the student elsewhere, nor back to the login screens.
 */
export function studentCallback(value: string | undefined): string {
  if (!value?.startsWith('/') || value.startsWith('//') || /[\\\s]/.test(value)) return LEARN_HOME;
  const resolved = new URL(value, SAME_ORIGIN);
  if (resolved.origin !== SAME_ORIGIN) return LEARN_HOME;
  const path = resolved.pathname;
  const inArea = path === LEARN_HOME || path.startsWith(`${LEARN_HOME}/`);
  const signIn = /^\/learn\/(login|forgot-password|new-password)(\/|$)/.test(path);
  return inArea && !signIn ? `${path}${resolved.search}` : LEARN_HOME;
}

/** The login page set to bring the visitor back to `path` of the student area. */
export function studentLoginUrl(path: string): string {
  const back = studentCallback(path);
  return back === LEARN_HOME
    ? `${LEARN_HOME}/login`
    : `${LEARN_HOME}/login?${new URLSearchParams({ callbackURL: back }).toString()}`;
}

// ---- Places ----------------------------------------------------------------------------------------------------------

export function coursePagePath(slug: string): string {
  return `${LEARN_HOME}/courses/${encodeURIComponent(slug)}`;
}

export function lessonPagePath(slug: string, lessonId: string): string {
  return `${coursePagePath(slug)}/lessons/${encodeURIComponent(lessonId)}`;
}

/** A calendar day (`YYYY-MM-DD`) as a moment to format with `timeZone: 'UTC'`: "08.12" whatever the viewer's zone. */
export function calendarDate(day: string): Date {
  return new Date(`${day}T12:00:00Z`);
}

/** Where a lesson sits in its course: "Moduł 2 · lekcja 2 z 3", and its neighbours in program order. */
export interface LessonPlace {
  lesson: LessonSummary;
  /** 1-based. */
  moduleNumber: number;
  moduleId: string;
  moduleTitle: string;
  /** 1-based, within its module. */
  lessonNumber: number;
  lessonsInModule: number;
  previousId: string | null;
  nextId: string | null;
}

/** The lesson's place in the course's program, or null when it is not one of its lessons. */
export function lessonPlace(course: CourseDetail, lessonId: string): LessonPlace | null {
  const program = course.modules.flatMap((module, moduleIndex) =>
    module.lessons.map((lesson, lessonIndex) => ({ module, moduleIndex, lesson, lessonIndex })),
  );
  const index = program.findIndex((each) => each.lesson.id === lessonId);
  const found = program[index];
  if (!found) return null;
  return {
    lesson: found.lesson,
    moduleNumber: found.moduleIndex + 1,
    moduleId: found.module.id,
    moduleTitle: found.module.title,
    lessonNumber: found.lessonIndex + 1,
    lessonsInModule: found.module.lessons.length,
    previousId: program[index - 1]?.lesson.id ?? null,
    nextId: program[index + 1]?.lesson.id ?? null,
  };
}

// ---- Progress --------------------------------------------------------------------------------------------------------

/** A lesson's mark in the program (mockup StudentCourse): ✓ "ukończona", ▶ "w trakcie", ○ "do zrobienia", 🔒. */
export type LessonMark = 'completed' | 'in-progress' | 'todo' | 'locked';

/** The mark of a lesson the student may not open is a lock; started is a lesson with a position or watched time. */
export function lessonMark(progress: LessonProgressSummary | undefined): LessonMark {
  if (!progress || progress.availability.state !== 'available') return 'locked';
  if (progress.completed) return 'completed';
  const started = progress.positionSeconds > 0 || (progress.watchedPercent ?? 0) > 0;
  return started ? 'in-progress' : 'todo';
}

/** A preview by the platform's owner or admin: every lesson open, nothing done, nothing recorded. */
export function previewProgress(course: CourseDetail): CourseProgress {
  const lessons = course.modules.flatMap((module) =>
    module.lessons.map((lesson): LessonProgressSummary => ({
      lessonId: lesson.id,
      completed: false,
      watchedPercent: null,
      positionSeconds: 0,
      availability: { state: 'available' },
    })),
  );
  const first = lessons[0]?.lessonId ?? null;
  return {
    lessons,
    completedCount: 0,
    total: lessons.length,
    percent: 0,
    nextLessonId: first,
    resumeLessonId: null,
    opensOn: null,
  };
}

/** The progress of each lesson, by its id. */
export function progressByLesson(progress: CourseProgress): Map<string, LessonProgressSummary> {
  return new Map(progress.lessons.map((each) => [each.lessonId, each]));
}

/** A module's line in the program: "3 z 3", or "od 08.12" while none of its lessons is open yet. */
export type ModuleSummary =
  { kind: 'count'; completed: number; total: number } | { kind: 'opens'; opensOn: string };

export function moduleSummary(
  lessons: readonly (LessonProgressSummary | undefined)[],
): ModuleSummary {
  const dates = lessons.flatMap((each) =>
    each?.availability.state === 'locked' ? [each.availability.opensOn] : [],
  );
  if (lessons.length > 0 && dates.length === lessons.length) {
    return { kind: 'opens', opensOn: [...dates].sort()[0] ?? '' };
  }
  return {
    kind: 'count',
    completed: lessons.filter((each) => each?.completed).length,
    total: lessons.length,
  };
}

// ---- Comments ------------------------------------------------------------------------------------------------------

export type CommentErrorKey = 'commentRequired' | 'minLength' | 'maxLength';

/** The comment form's inline error (mockup Lesson: "Napisz komentarz.", the minimum and the maximum). */
export function commentError(body: string): { key: CommentErrorKey; count: number } | undefined {
  // Counted like the module's schema: the trimmed text's length.
  const text = body.trim();
  const count = text.length;
  if (count === 0) return { key: 'commentRequired', count };
  if (count < COMMENT_MIN) return { key: 'minLength', count };
  if (count > COMMENT_MAX) return { key: 'maxLength', count };
  return undefined;
}

/** Days shown as "N dni temu" before a comment shows its date. */
const DAYS_AGO_MAX = 6;

export type CommentAge =
  | { kind: 'today' }
  | { kind: 'yesterday' }
  | { kind: 'days'; days: number }
  | { kind: 'date'; at: Date; thisYear: boolean };

/** "dziś", "wczoraj", "2 dni temu" or a date, by the platform's calendar. */
export function commentAge(createdAt: Date, now: Date, timeZone: string): CommentAge {
  const day = calendarDay(createdAt, timeZone);
  const today = calendarDay(now, timeZone);
  if (day >= today) return { kind: 'today' };
  if (day === previousDay(today)) return { kind: 'yesterday' };
  const days = Math.round((Date.parse(today) - Date.parse(day)) / (24 * 60 * 60 * 1000));
  if (days <= DAYS_AGO_MAX) return { kind: 'days', days };
  return { kind: 'date', at: createdAt, thisYear: day.slice(0, 4) === today.slice(0, 4) };
}

// ---- Watching ------------------------------------------------------------------------------------------------------

/** How often the player reports what was watched (ADR 0029: about every 15 seconds). */
export const WATCH_REPORT_MS = 15_000;

/** A jump of the position larger than this (in seconds of real time, times the speed) is a seek, not playback. */
const PLAYBACK_STEP_MAX = 2;

/** What the next report carries: whole seconds played since the last one and where the player is. */
export interface WatchReport {
  deltaSeconds: number;
  positionSeconds: number;
}

/**
 * Counts the seconds a player actually played from its time updates: skips, seeks and replays of the same second do
 * not count; whole seconds are reported, the rest carries over to the next report.
 */
export class WatchTracker {
  private last: number | null = null;
  private played = 0;
  private position = 0;
  private reportedPosition = 0;
  /** A report that did not reach the server leaves its position to send again. */
  private positionUnsent = false;

  constructor(startAt = 0) {
    this.position = startAt;
    this.reportedPosition = startAt;
  }

  /** A time update of the player at `seconds`, playing at `rate`. */
  update(seconds: number, rate = 1): void {
    if (!Number.isFinite(seconds)) return;
    const step = this.last === null ? 0 : seconds - this.last;
    if (step > 0 && step <= PLAYBACK_STEP_MAX * Math.max(rate, 1)) this.played += step;
    this.last = seconds;
    this.position = seconds;
  }

  /** The player jumped (seeking): the next update starts counting from there. */
  seek(seconds: number): void {
    if (!Number.isFinite(seconds)) return;
    this.last = seconds;
    this.position = seconds;
  }

  /** The report to send now, or null when nothing changed; taking it starts the next period. */
  take(): WatchReport | null {
    const deltaSeconds = Math.round(this.played);
    const moved = this.positionUnsent || Math.abs(this.position - this.reportedPosition) >= 1;
    if (deltaSeconds === 0 && !moved) return null;
    this.played -= deltaSeconds;
    this.reportedPosition = this.position;
    this.positionUnsent = false;
    return { deltaSeconds, positionSeconds: Math.round(this.position) };
  }

  /** A report that never reached the server: its seconds go to the next one, with the position then. */
  restore(report: WatchReport): void {
    this.played += report.deltaSeconds;
    this.positionUnsent = true;
  }
}

/** Where a player resumes: the saved position, unless the video was (nearly) watched to its end. */
export function resumeAt(positionSeconds: number, durationSeconds: number | null): number {
  if (positionSeconds <= 0) return 0;
  if (durationSeconds !== null && positionSeconds >= durationSeconds - 1) return 0;
  return positionSeconds;
}

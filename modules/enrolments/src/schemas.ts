import { z } from 'zod';
import {
  MONTH,
  STUDENTS_PAGE_SIZE_MAX,
  STUDENT_STATUSES,
  VIDEO_SECONDS_MAX,
  isTimeZone,
} from './rules';

// What the module accepts, checked whatever the screen checked (CLAUDE.md invariant 11).

/**
 * Adding a student to a course. The course id is looked up (an id that names no course is `not-found`); the user
 * id is a Better Auth user's. `accessUntil` null is access without an end.
 */
export const ENROL_SCHEMA = z.object({
  courseId: z.string(),
  userId: z.uuid(),
  accessUntil: z.date().nullable(),
  /** `trial` opens the course to try: it always has an end (ADR 0053). */
  source: z.enum(['manual', 'trial']).default('manual'),
  welcome: z.boolean(),
  now: z.date().optional(),
});
export type EnrolInput = z.input<typeof ENROL_SCHEMA>;

/** A page of a course's students; `userIds` is a search the caller ran over the accounts. */
export const COURSE_STUDENTS_SCHEMA = z.object({
  userIds: z.array(z.uuid()).readonly().optional(),
  status: z.enum(STUDENT_STATUSES).optional(),
  page: z.number().int().min(1),
  pageSize: z.number().int().min(1).max(STUDENTS_PAGE_SIZE_MAX),
  now: z.date().optional(),
});
export type CourseStudentsOptions = z.input<typeof COURSE_STUDENTS_SCHEMA>;

export const MONTH_SCHEMA = z.string().regex(MONTH);

/** The platform's time zone, which release dates are read in. */
const timeZone = z.string().refine(isTimeZone, 'Unknown time zone');

const lessonFields = {
  userId: z.uuid(),
  /** Ids from a URL: one that names no course or lesson of the course is `not-found`. */
  courseId: z.string(),
  lessonId: z.string(),
  timeZone,
  now: z.date().optional(),
};

/** A student's step in one lesson: opening it, or completing it with the button. */
export const LESSON_STEP_SCHEMA = z.object(lessonFields);
export type LessonStepInput = z.input<typeof LESSON_STEP_SCHEMA>;

/** A quiz the student passed, now or when their answers were graded. */
export const PASS_LESSON_SCHEMA = z.object({
  userId: z.uuid(),
  courseId: z.uuid(),
  lessonId: z.uuid(),
  now: z.date().optional(),
});
export type PassLessonInput = z.input<typeof PASS_LESSON_SCHEMA>;

/**
 * A heartbeat of the player. Seconds are clamped by the module (see `countedSeconds`; the position stays within the
 * video). `durationSeconds` is the video module's stored length, read on the server: never a value from the request.
 */
export const WATCH_SCHEMA = z.object({
  ...lessonFields,
  positionSeconds: z.number().max(VIDEO_SECONDS_MAX),
  deltaSeconds: z.number(),
  durationSeconds: z.number().int().min(1).max(VIDEO_SECONDS_MAX),
});
export type WatchInput = z.input<typeof WATCH_SCHEMA>;

/** A student's progress in a course; `durations` are the lessons' video lengths in seconds, by video id. */
export const COURSE_PROGRESS_SCHEMA = z.object({
  userId: z.uuid(),
  courseId: z.string(),
  timeZone,
  durations: z.record(z.string(), z.number().min(0)).optional(),
  now: z.date().optional(),
});
export type CourseProgressInput = z.input<typeof COURSE_PROGRESS_SCHEMA>;

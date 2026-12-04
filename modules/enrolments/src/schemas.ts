import { z } from 'zod';
import { MONTH, STUDENTS_PAGE_SIZE_MAX, STUDENT_STATUSES } from './rules';

// What the module accepts, checked whatever the screen checked (CLAUDE.md invariant 11).

/**
 * Adding a student to a course. The course id is looked up (an id that names no course is `not-found`); the user
 * id is a Better Auth user's. `accessUntil` null is access without an end.
 */
export const ENROL_SCHEMA = z.object({
  courseId: z.string(),
  userId: z.uuid(),
  accessUntil: z.date().nullable(),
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

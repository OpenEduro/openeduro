import type { NamedLesson } from '@openeduro/courses';
import { z } from 'zod';

/**
 * - `not-found`: no such assignment, work or file on this platform, or it is another person's;
 * - `conflict`: the assignment was saved elsewhere since the editor loaded it (another tab);
 * - `not-available`: the student may not open the assignment now, or it has no instructions yet;
 * - `passed`: the student passed it already; for a grade, that passed work cannot be taken back;
 * - `waiting`: earlier work waits for its grade;
 * - `no-attempts`: the student used them all;
 * - `too-many`: UPLOADS_PER_HOUR files within an hour;
 * - `invalid-type`, `too-large`, `empty`: the assignment does not take such a file;
 * - `uploading`: the file has not arrived yet;
 * - `incomplete`: nothing to hand in: no file and no text;
 * - `invalid-points`: more points than the work can get;
 * - `comment-required`: work that needs changes says what to change;
 * - `superseded`: the student sent newer work;
 * - `not-needed`: another attempt would change nothing: the student still has some, or passed.
 */
export type AssignmentErrorCode =
  | 'not-found'
  | 'conflict'
  | 'not-available'
  | 'passed'
  | 'waiting'
  | 'no-attempts'
  | 'too-many'
  | 'invalid-type'
  | 'too-large'
  | 'empty'
  | 'incomplete'
  | 'invalid-points'
  | 'comment-required'
  | 'superseded'
  | 'not-needed';

/** An expected refusal; screens show their own translated text for `code`. */
export class AssignmentError extends Error {
  readonly code: AssignmentErrorCode;

  constructor(code: AssignmentErrorCode) {
    super(`Assignment error: ${code}`);
    this.name = 'AssignmentError';
    this.code = code;
  }
}

/** The course is not published while these assignments have no instructions (D10). */
export class EmptyAssignmentsError extends Error {
  readonly lessons: readonly NamedLesson[];

  constructor(lessons: readonly NamedLesson[]) {
    super('Assignments without instructions');
    this.name = 'EmptyAssignmentsError';
    this.lessons = lessons;
  }
}

const UUID = z.uuid();

/** An id from a URL or a form: anything but a UUID names no row. */
export const isId = (value: string): boolean => UUID.safeParse(value).success;

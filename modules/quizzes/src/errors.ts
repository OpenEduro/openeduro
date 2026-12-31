import type { NamedLesson } from '@openeduro/courses';
import { z } from 'zod';

/**
 * - `not-found`: no such quiz or attempt on this platform, or it is another person's;
 * - `conflict`: the quiz was saved elsewhere since the editor loaded it (another tab);
 * - `not-available`: the student may not open the quiz now, or it has no questions yet;
 * - `passed`: the student passed it already;
 * - `waiting`: an earlier attempt waits for its grade;
 * - `no-attempts`: the student used them all;
 * - `too-many`: STARTS_PER_HOUR attempts within the last hour;
 * - `sent`: the attempt is over, and its answers can no longer change;
 * - `incomplete`: some questions are without an answer, or some answers without a grade (`items`: their questions);
 * - `not-needed`: another attempt would change nothing: the student still has some, or passed.
 */
export type QuizErrorCode =
  | 'not-found'
  | 'conflict'
  | 'not-available'
  | 'passed'
  | 'waiting'
  | 'no-attempts'
  | 'too-many'
  | 'sent'
  | 'incomplete'
  | 'not-needed';

/** An expected refusal; screens show their own translated text for `code`. */
export class QuizError extends Error {
  readonly code: QuizErrorCode;
  readonly items: readonly string[];

  constructor(code: QuizErrorCode, items: readonly string[] = []) {
    super(`Quiz error: ${code}`);
    this.name = 'QuizError';
    this.code = code;
    this.items = items;
  }
}

/** The course is not published while these quizzes have no questions (D8). */
export class EmptyQuizzesError extends Error {
  readonly lessons: readonly NamedLesson[];

  constructor(lessons: readonly NamedLesson[]) {
    super('Quizzes without questions');
    this.name = 'EmptyQuizzesError';
    this.lessons = lessons;
  }
}

const UUID = z.uuid();

/** An id from a URL or a form: anything but a UUID names no row. */
export const isId = (value: string): boolean => UUID.safeParse(value).success;

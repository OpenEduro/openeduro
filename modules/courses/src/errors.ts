import type { DocumentProblem } from '@openeduro/page-document/document';
import { z } from 'zod';

/**
 * - `not-found`: no such course, module or lesson on this platform (RLS hides other platforms' rows);
 * - `slug-taken`: another course of the platform has the address;
 * - `no-lessons`: a course without lessons cannot be published;
 * - `invalid-target`: a lesson or module may only move within its own course;
 * - `invalid-kind`: a quiz stays a quiz, and another lesson does not become one;
 * - `invalid-media`: no such ready video or file of the right kind on this platform;
 * - `too-many-files`: the lesson already has the most files to download;
 * - `invalid-prerequisite`: the prerequisite is not another course of this platform, or it would close a cycle;
 * - `conflict`: the lesson's content was saved elsewhere since the editor loaded it (another tab);
 * - `invalid-document`: the lesson's content is refused (`problems` says where);
 * - `invalid-image`: an image that is not a ready image of this lesson;
 * - `empty-text-lessons`: a course cannot be published while a text lesson has no content (`lessons` names them);
 * - `is-prerequisite`: another course of the platform requires this one, so it cannot be deleted (ADR 0035).
 */
export type CourseErrorCode =
  | 'not-found'
  | 'slug-taken'
  | 'no-lessons'
  | 'invalid-target'
  | 'invalid-kind'
  | 'invalid-media'
  | 'too-many-files'
  | 'invalid-prerequisite'
  | 'conflict'
  | 'invalid-document'
  | 'invalid-image'
  | 'empty-text-lessons'
  | 'is-prerequisite';

/** A lesson a refusal names, so the screen can say which one to fix. */
export interface NamedLesson {
  id: string;
  title: string;
}

export interface CourseErrorDetails {
  /** Where a refused lesson document breaks the rules (`invalid-document`). */
  problems?: readonly DocumentProblem[];
  /** The lessons to fill first, in program order (`empty-text-lessons`). */
  lessons?: readonly NamedLesson[];
}

/** An expected refusal; screens show their own translated text for `code`. */
export class CourseError extends Error {
  readonly code: CourseErrorCode;
  readonly problems: readonly DocumentProblem[];
  readonly lessons: readonly NamedLesson[];

  constructor(code: CourseErrorCode, { problems = [], lessons = [] }: CourseErrorDetails = {}) {
    super(`Course error: ${code}`);
    this.name = 'CourseError';
    this.code = code;
    this.problems = problems;
    this.lessons = lessons;
  }
}

const UUID = z.uuid();

/** An id from a URL or a form: anything but a UUID cannot name a row, so it is simply not found. */
export function assertId(id: string): void {
  if (!UUID.safeParse(id).success) throw new CourseError('not-found');
}

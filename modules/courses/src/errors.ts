import { z } from 'zod';

/**
 * - `not-found`: no such course, module or lesson on this platform (RLS hides other platforms' rows);
 * - `slug-taken`: another course of the platform has the address;
 * - `no-lessons`: a course without lessons cannot be published;
 * - `invalid-target`: a lesson or module may only move within its own course;
 * - `invalid-media`: no such ready video or file of the right kind on this platform;
 * - `too-many-files`: the lesson already has the most files to download;
 * - `invalid-prerequisite`: the prerequisite is not another course of this platform, or it would close a cycle.
 */
export type CourseErrorCode =
  | 'not-found'
  | 'slug-taken'
  | 'no-lessons'
  | 'invalid-target'
  | 'invalid-media'
  | 'too-many-files'
  | 'invalid-prerequisite';

/** An expected refusal; screens show their own translated text for `code`. */
export class CourseError extends Error {
  readonly code: CourseErrorCode;

  constructor(code: CourseErrorCode) {
    super(`Course error: ${code}`);
    this.name = 'CourseError';
    this.code = code;
  }
}

const UUID = z.uuid();

/** An id from a URL or a form: anything but a UUID cannot name a row, so it is simply not found. */
export function assertId(id: string): void {
  if (!UUID.safeParse(id).success) throw new CourseError('not-found');
}

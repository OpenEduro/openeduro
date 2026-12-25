/**
 * - `not-found`: no such course (or enrolment) on this platform (RLS hides other platforms' rows), or the lesson is
 *   not one of the course's;
 * - `already-enrolled`: the person has the course and their access lasts ("Ta osoba ma już dostęp do kursu.");
 * - `course-full`: every seat of the course's capacity is taken by a student whose access did not expire;
 * - `invalid-access`: the end of access is not in the future;
 * - `not-available`: the student may not open the lesson now (no access, the prerequisite, or not released yet);
 * - `not-revocable`: the access was bought, so only a refund ends it (ADR 0038);
 * - `not-manual`: the lesson is completed by watching its video, not with the button.
 */
export type EnrolmentErrorCode =
  | 'not-found'
  | 'already-enrolled'
  | 'course-full'
  | 'invalid-access'
  | 'not-available'
  | 'not-revocable'
  | 'not-manual';

/** An expected refusal; screens show their own translated text for `code`. */
export class EnrolmentError extends Error {
  readonly code: EnrolmentErrorCode;

  constructor(code: EnrolmentErrorCode) {
    super(`Enrolment error: ${code}`);
    this.name = 'EnrolmentError';
    this.code = code;
  }
}

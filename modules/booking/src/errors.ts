import { z } from 'zod';

/**
 * - `not-found`: no such meeting, type or package on this platform, or it is another person's;
 * - `conflict`: the form's data was saved elsewhere since it loaded (another tab);
 * - `slot-taken`: the time is no longer free;
 * - `wrong-price`: a free type cannot be paid for, and a paid one is not free;
 * - `no-package`: no package of this type has a meeting left;
 * - `too-many`: the person has enough upcoming free meetings, or times held at once;
 * - `too-late`: the meeting has begun, or the time for a free change is over;
 * - `hold-ended`: the time was not paid for or confirmed soon enough;
 * - `in-use`: a type with meetings or packages is switched off, not deleted; a service a type makes links with stays;
 * - `not-connected`: the place needs Google or Zoom, which the platform has not connected;
 * - `secret-required`: Zoom's secret is needed again for another account or app.
 */
export type BookingErrorCode =
  | 'not-found'
  | 'conflict'
  | 'slot-taken'
  | 'wrong-price'
  | 'no-package'
  | 'too-many'
  | 'too-late'
  | 'hold-ended'
  | 'in-use'
  | 'not-connected'
  | 'secret-required';

/** An expected refusal; screens show their own translated text for `code`. */
export class BookingError extends Error {
  readonly code: BookingErrorCode;

  constructor(code: BookingErrorCode) {
    super(`Booking error: ${code}`);
    this.name = 'BookingError';
    this.code = code;
  }
}

const UUID = z.uuid();

/** An id from a URL or a form: anything but a UUID names no row. */
export const isId = (value: string): boolean => UUID.safeParse(value).success;

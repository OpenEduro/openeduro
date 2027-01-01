import { z } from 'zod';

/**
 * - `not-found`: no such course or certificate on this platform, or it is another person's;
 * - `conflict`: the settings were saved elsewhere since the form loaded them (another tab);
 * - `not-enabled`: the course issues no certificates;
 * - `already-issued`: the student has a valid certificate of this course;
 * - `revoked`: it was revoked already, which nothing undoes.
 */
export type CertificateErrorCode =
  'not-found' | 'conflict' | 'not-enabled' | 'already-issued' | 'revoked';

/** An expected refusal; screens show their own translated text for `code`. */
export class CertificateError extends Error {
  readonly code: CertificateErrorCode;

  constructor(code: CertificateErrorCode) {
    super(`Certificate error: ${code}`);
    this.name = 'CertificateError';
    this.code = code;
  }
}

const UUID = z.uuid();

/** An id from a URL or a form: anything but a UUID names no row. */
export const isId = (value: string): boolean => UUID.safeParse(value).success;

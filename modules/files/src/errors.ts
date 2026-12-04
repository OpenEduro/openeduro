import { z } from 'zod';

/**
 * - `not-found`: no such file on this platform (RLS hides other platforms' files), or not of the expected purpose;
 * - `invalid-type`: the purpose does not allow the file's extension, or the name has none;
 * - `too-large`: empty, or above the purpose's limit;
 * - `invalid-file`: the uploaded bytes are not what the purpose needs (e.g. a logo that is not a safe image);
 * - `not-uploaded`: completing a file that storage does not have (yet), or of another size than announced;
 * - `not-pending`: the upload is already complete or discarded;
 * - `invalid-part`: a multipart upload has no such part, or the part is not of its fixed size.
 */
export type FileErrorCode =
  | 'not-found'
  | 'invalid-type'
  | 'too-large'
  | 'invalid-file'
  | 'not-uploaded'
  | 'not-pending'
  | 'invalid-part';

/** An expected refusal; screens show their own translated text for `code`. */
export class FileError extends Error {
  readonly code: FileErrorCode;

  constructor(code: FileErrorCode) {
    super(`File error: ${code}`);
    this.name = 'FileError';
    this.code = code;
  }
}

const UUID = z.uuid();

/** An id from a form or another module: anything but a UUID cannot name a file, so it is simply not found. */
export function assertFileId(id: string): void {
  if (!UUID.safeParse(id).success) throw new FileError('not-found');
}

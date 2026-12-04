import type { BunnyKey } from './rules';

/**
 * - `not-found`: no such video on this platform (RLS hides other platforms' videos), or it was discarded;
 * - `not-ready`: the video cannot play yet (uploading, processing or failed);
 * - `not-uploading`: the video's upload is already complete;
 * - `not-uploaded`: storage does not have the whole upload yet;
 * - `invalid-type`: the provider does not take the file's type;
 * - `too-large`: empty, or above 20 GB;
 * - `keys-required`: a Bunny library needs these keys the first time (`fields`);
 * - `bunny-rejected`: Bunny refused the library id or its API key;
 * - `bunny-unreachable`: Bunny did not answer;
 * - `library-in-use`: another Bunny library while videos of the saved one are in use;
 * - `no-account`: the platform has no account at the video's provider any more.
 */
export type VideoErrorCode =
  | 'not-found'
  | 'not-ready'
  | 'not-uploading'
  | 'not-uploaded'
  | 'invalid-type'
  | 'too-large'
  | 'keys-required'
  | 'bunny-rejected'
  | 'bunny-unreachable'
  | 'library-in-use'
  | 'no-account';

/** An expected refusal; screens show their own translated text for `code` (and `fields`). */
export class VideoError extends Error {
  readonly code: VideoErrorCode;
  readonly fields: readonly BunnyKey[];

  constructor(code: VideoErrorCode, fields: readonly BunnyKey[] = []) {
    super(`Video error: ${code}`);
    this.name = 'VideoError';
    this.code = code;
    this.fields = fields;
  }
}

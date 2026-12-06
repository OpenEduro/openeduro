/**
 * - `not-found`: no such comment on this platform (RLS hides other platforms' rows), or the lesson is not one of the
 *   course's;
 * - `forbidden`: only the comment's author or a moderator (the platform's owner or admin) may delete it;
 * - `invalid`: the text is shorter than COMMENT_MIN or longer than COMMENT_MAX characters after trimming;
 * - `too-many`: the person added COMMENTS_PER_MINUTE comments on the platform within the last minute.
 */
export type CommentErrorCode = 'not-found' | 'forbidden' | 'invalid' | 'too-many';

/** An expected refusal; screens show their own translated text for `code`. */
export class CommentError extends Error {
  readonly code: CommentErrorCode;

  constructor(code: CommentErrorCode) {
    super(`Comment error: ${code}`);
    this.name = 'CommentError';
    this.code = code;
  }
}

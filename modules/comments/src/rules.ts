// Rules of a lesson's comments (mockup Lesson "Komentarze"; PLAN 2.3b). Browsers load this file through
// `@openeduro/comments/rules` for inline validation, so it stays free of server-only imports.
import { z } from 'zod';

/** A comment's length in characters, after trimming. */
export const COMMENT_MIN = 2;
export const COMMENT_MAX = 2000;

/** Most comments one person may add on a platform within a minute. */
export const COMMENTS_PER_MINUTE = 5;

/** Most comments on one page of a lesson's comments. */
export const COMMENTS_PAGE_SIZE_MAX = 100;

/** A comment's text: trimmed, {@link COMMENT_MIN}–{@link COMMENT_MAX} characters. */
export const COMMENT_BODY_SCHEMA = z.string().trim().min(COMMENT_MIN).max(COMMENT_MAX);

/** The comment form, checked in the browser and again by the module. */
export const COMMENT_SCHEMA = z.object({ body: COMMENT_BODY_SCHEMA });
export type CommentInput = z.input<typeof COMMENT_SCHEMA>;

import type { DocumentProblem } from '@openeduro/page-document/document';
import { z } from 'zod';

/**
 * - `not-found`: no such page or version on this platform (RLS hides other platforms' rows);
 * - `path-taken`: another page of the platform has the address;
 * - `item-taken`: another page of the platform sells the course or product (ADR 0043);
 * - `invalid-item`: the platform has no such course or product;
 * - `conflict`: the page was saved elsewhere since the editor loaded it (another tab);
 * - `invalid-document`: the page's structure or values are refused (`problems` says where);
 * - `invalid-image`: an image that is not a ready image of this page.
 */
export type PageErrorCode =
  | 'not-found'
  | 'path-taken'
  | 'item-taken'
  | 'invalid-item'
  | 'conflict'
  | 'invalid-document'
  | 'invalid-image';

/** An expected refusal; screens show their own translated text for `code`. */
export class PageError extends Error {
  readonly code: PageErrorCode;
  readonly problems: readonly DocumentProblem[];

  constructor(code: PageErrorCode, problems: readonly DocumentProblem[] = []) {
    super(`Page error: ${code}`);
    this.name = 'PageError';
    this.code = code;
    this.problems = problems;
  }
}

const UUID = z.uuid();

/** An id from a URL or a form: anything but a UUID cannot name a row, so it is simply not found. */
export function assertId(id: string): void {
  if (!UUID.safeParse(id).success) throw new PageError('not-found');
}

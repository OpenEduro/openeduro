import { z } from 'zod';
import type { FunnelProblem } from './rules';

/**
 * - `not-found`: no such funnel on this platform;
 * - `conflict`: the draft was saved elsewhere since the editor loaded it;
 * - `invalid-definition`: not a funnel's structure or values;
 * - `incomplete`: not ready to publish (`problems` says where);
 * - `not-published`: only a published funnel is paused.
 */
export type FunnelErrorCode =
  'not-found' | 'conflict' | 'invalid-definition' | 'incomplete' | 'not-published';

/** An expected refusal; screens show their own translated text for `code`. */
export class FunnelError extends Error {
  readonly code: FunnelErrorCode;
  readonly problems: readonly FunnelProblem[];

  constructor(code: FunnelErrorCode, problems: readonly FunnelProblem[] = []) {
    super(`Funnel error: ${code}`);
    this.name = 'FunnelError';
    this.code = code;
    this.problems = problems;
  }
}

/** Anything but a UUID cannot name a row. */
export const isId = (id: string): boolean => z.uuid().safeParse(id).success;

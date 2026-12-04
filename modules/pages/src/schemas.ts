import { z } from 'zod';
import {
  PAGE_LANGUAGES,
  PAGE_NAME_MAX_LENGTH,
  PAGE_NAME_MIN_LENGTH,
  PAGE_TEMPLATES,
  normalizePagePath,
  pagePathProblem,
} from './rules';

// What the module saves, checked whatever the screen checked (CLAUDE.md invariant 11). The web forms show the same
// rules inline through `@openeduro/pages/rules`.

const name = z.string().trim().min(PAGE_NAME_MIN_LENGTH).max(PAGE_NAME_MAX_LENGTH);
const path = z
  .string()
  .max(1000)
  .transform(normalizePagePath)
  .refine((value) => pagePathProblem(value) === null);

export const NEW_PAGE_SCHEMA = z.object({
  name,
  path,
  template: z.enum(PAGE_TEMPLATES),
  language: z.enum(PAGE_LANGUAGES),
});
export type NewPageInput = z.input<typeof NEW_PAGE_SCHEMA>;

export const PAGE_SETTINGS_SCHEMA = z.object({ name, path });
export type PageSettingsInput = z.input<typeof PAGE_SETTINGS_SCHEMA>;

export const SAVE_DRAFT_SCHEMA = z.object({
  revision: z.int().min(0),
  document: z.unknown(),
});
export type SaveDraftInput = z.input<typeof SAVE_DRAFT_SCHEMA>;

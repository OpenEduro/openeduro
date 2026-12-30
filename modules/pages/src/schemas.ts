import { z } from 'zod';
import {
  PAGE_ITEM_KINDS,
  PAGE_LANGUAGES,
  PAGE_NAME_MAX_LENGTH,
  PAGE_NAME_MIN_LENGTH,
  PAGE_TEMPLATES,
  normalizePagePath,
  pagePathProblem,
} from './rules';

// What the module saves, checked whatever the screen checked (CLAUDE.md invariant 11). The web forms show the same
// rules inline through `@openeduro/pages/rules`.

/** Longer than any title of a course or a product. */
const ITEM_TITLE_MAX_LENGTH = 500;

const name = z.string().trim().min(PAGE_NAME_MIN_LENGTH).max(PAGE_NAME_MAX_LENGTH);
const path = z
  .string()
  .max(1000)
  .transform(normalizePagePath)
  .refine((value) => pagePathProblem(value) === null);

/** The course or product the page sells (ADR 0043); the app checks that the platform has it. */
const item = z.object({ kind: z.enum(PAGE_ITEM_KINDS), id: z.uuid() }).nullable();

export const NEW_PAGE_SCHEMA = z.object({
  name,
  path,
  template: z.enum(PAGE_TEMPLATES),
  language: z.enum(PAGE_LANGUAGES),
  item: item.default(null),
  /** The item's title, for the template. */
  itemTitle: z.string().max(ITEM_TITLE_MAX_LENGTH).optional(),
});
export type NewPageInput = z.input<typeof NEW_PAGE_SCHEMA>;

/** Settings without an `item` keep the one the page has; null removes it. */
export const PAGE_SETTINGS_SCHEMA = z.object({ name, path, item: item.optional() });
export type PageSettingsInput = z.input<typeof PAGE_SETTINGS_SCHEMA>;

export const SAVE_DRAFT_SCHEMA = z.object({
  revision: z.int().min(0),
  document: z.unknown(),
});
export type SaveDraftInput = z.input<typeof SAVE_DRAFT_SCHEMA>;

import {
  validateDocument,
  type DocumentCheck,
  type ExtraBlocks,
} from '@openeduro/page-document/document';
import { z } from 'zod';
import { blockTypeOf, type Theme, type ThemeBlock, type ThemeBlockType } from './theme';
import { defaultTheme } from './themes/default';
import { minimalTheme } from './themes/minimal';
import { warmTheme } from './themes/warm';

export const DEFAULT_THEME_ID = defaultTheme.id;

/** The themes of this installation (ADR 0040). A self-hosted one adds its own package here and builds the app. */
export const installedThemes: readonly Theme[] = [defaultTheme, warmTheme, minimalTheme];

/** A platform's theme by its stored id; Default without one, or when it is no longer installed. */
export const themeOf = (id: string | null | undefined): Theme =>
  installedThemes.find((theme) => theme.id === id) ?? defaultTheme;

export interface InstalledBlock extends ThemeBlock {
  type: ThemeBlockType;
  themeId: string;
}

/** The blocks of every installed theme: one stays on a page after its platform changes the theme. */
export const installedThemeBlocks: readonly InstalledBlock[] = installedThemes.flatMap((theme) =>
  theme.blocks.map((block) => ({
    ...block,
    type: blockTypeOf(theme.id, block.name),
    themeId: theme.id,
  })),
);

export const themeBlockOf = (type: unknown): InstalledBlock | undefined =>
  installedThemeBlocks.find((block) => block.type === type);

/** Most characters of a theme block's field, as the builder's own short texts. */
const FIELD_LENGTH = 2000;

const THEME_BLOCK_SCHEMAS: ExtraBlocks = Object.fromEntries(
  installedThemeBlocks.map(({ type, fields }) => [
    type,
    Object.fromEntries(
      Object.keys(fields).map((name) => [name, z.string().max(FIELD_LENGTH).optional()]),
    ),
  ]),
);

/** `validateDocument` for a page, which may hold the themes' blocks; a lesson may not (ADR 0031). */
export const validatePageDocument = (raw: unknown): DocumentCheck =>
  validateDocument(raw, THEME_BLOCK_SCHEMAS);

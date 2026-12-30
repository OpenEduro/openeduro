import { contrastRatio } from '@openeduro/design-tokens';
import { COLOR_TOKENS } from '@openeduro/page-document/styles/values';
import { z } from 'zod';

/**
 * The contract of a public theme (PLAN 4, ADR 0040): data only, free of React, so the pages module can read it too.
 * It is public from its first version: a breaking change needs a new major `SDK_VERSION`.
 */
export const SDK_VERSION = '1.0.0';

/** The colours a creator may pick, and the ones only the blocks' base look uses. */
export const THEME_COLORS = [
  ...COLOR_TOKENS,
  'borderStrong',
  'controlBorder',
  'ring',
  'dangerForeground',
] as const;
export type ThemeColor = (typeof THEME_COLORS)[number];

/** Fonts every visitor has: nothing is loaded from another server. */
export const THEME_FONTS = {
  system: "system-ui,-apple-system,'Segoe UI',Roboto,sans-serif",
  serif: "Georgia,'Times New Roman',serif",
} as const;

export const THEME_SHADOWS = {
  none: 'none',
  sm: '0 1px 2px rgba(0,0,0,0.05)',
  md: '0 4px 8px rgba(0,0,0,0.08)',
} as const;

/** Text on its background: 4.5:1 (WCAG 1.4.3). */
const TEXT_PAIRS: readonly (readonly [ThemeColor, ThemeColor])[] = [
  ...(['textPrimary', 'textSecondary', 'primary', 'dangerForeground'] as const).flatMap((text) =>
    (['background', 'surface', 'surfaceMuted'] as const).map((surface) => [text, surface] as const),
  ),
  ['primaryForeground', 'primary'],
  ['primaryForeground', 'primaryHover'],
  ['primaryForeground', 'primaryActive'],
  ['accentForeground', 'accent'],
  ['textPrimary', 'accent'],
];

/** Focus rings and the edges of controls: 3:1 (WCAG 1.4.11). */
const NON_TEXT_PAIRS: readonly (readonly [ThemeColor, ThemeColor])[] = (
  ['ring', 'controlBorder'] as const
).flatMap((edge) =>
  (['background', 'surface', 'surfaceMuted'] as const).map((surface) => [edge, surface] as const),
);

const SEMVER = /^\d+\.\d+\.\d+$/;
const major = (version: string) => version.split('.')[0];
const pixels = (max: number) => z.int().min(0).max(max);

/** A text in the languages of the interface. */
const labelSchema = z.strictObject({
  pl: z.string().min(1).max(80),
  en: z.string().min(1).max(80),
});

/** The longest `<theme>_<Name>`: a block's id is it, a dash and a UUID, of at most 64 characters. */
const BLOCK_TYPE_MAX = 27;

/** A block the theme brings: its text fields. Its render is in `renders.tsx`, apart from this data. */
const blockSchema = z.strictObject({
  name: z.string().regex(/^[A-Z][A-Za-z0-9]{0,24}$/),
  label: labelSchema,
  fields: z
    .record(
      z
        .string()
        .regex(/^[a-z][A-Za-z0-9]{0,30}$/)
        // The props every block has already.
        .refine((name) => !['id', 'styles', 'classes', 'css', 'puck'].includes(name)),
      z.strictObject({ kind: z.enum(['text', 'textarea']), label: labelSchema }),
    )
    .refine((fields) => Object.keys(fields).length > 0),
});

const themeSchema = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9-]{1,39}$/),
  /** The theme's name as the creator sees it: a proper name, the same in every language. */
  name: z.string().min(1).max(60),
  version: z.string().regex(SEMVER),
  /** The SDK version the theme was written for; its major has to be this SDK's. */
  sdk: z
    .string()
    .regex(SEMVER)
    .refine((version) => major(version) === major(SDK_VERSION), {
      message: `The theme needs another Theme SDK than ${SDK_VERSION}`,
    }),
  colors: z.strictObject(
    Object.fromEntries(
      THEME_COLORS.map((name) => [name, z.string().regex(/^#[0-9A-Fa-f]{6}$/)]),
    ) as Record<ThemeColor, z.ZodString>,
  ),
  fonts: z.strictObject({
    body: z.enum(Object.keys(THEME_FONTS) as (keyof typeof THEME_FONTS)[]),
    heading: z.enum(Object.keys(THEME_FONTS) as (keyof typeof THEME_FONTS)[]),
  }),
  /** Corners in pixels. */
  radius: z.strictObject({ sm: pixels(40), md: pixels(40), lg: pixels(40) }),
  /** The space under a block, in pixels. */
  space: pixels(64),
  buttonShadow: z.enum(Object.keys(THEME_SHADOWS) as (keyof typeof THEME_SHADOWS)[]),
  blocks: z
    .array(blockSchema)
    .refine((blocks) => new Set(blocks.map(({ name }) => name)).size === blocks.length)
    .default([]),
});

export type ThemeInput = z.input<typeof themeSchema>;
export type Theme = z.output<typeof themeSchema>;
export type ThemeColors = Theme['colors'];
export type ThemeBlock = Theme['blocks'][number];
export type ThemeBlockType = `${string}_${string}`;

/** A theme block's type in a page's document. */
export const blockTypeOf = (themeId: string, name: string): ThemeBlockType => `${themeId}_${name}`;

/** The pairs of a palette below WCAG AA, as `text on background`. */
export function failingPairs(colors: ThemeColors): string[] {
  const below = (pairs: typeof TEXT_PAIRS, needed: number) =>
    pairs.flatMap(([front, back]) =>
      contrastRatio(colors[front], colors[back]) < needed ? [`${front} on ${back}`] : [],
    );
  return [...below(TEXT_PAIRS, 4.5), ...below(NON_TEXT_PAIRS, 3)];
}

/** Checks a theme when the app starts; a theme that does not fit the contract stops it with the reason. */
export function defineTheme(input: ThemeInput): Theme {
  const theme = themeSchema.parse(input);
  // `themeColors` only darkens a brand colour, so black at least has to be readable on every surface (ADR 0040, D5).
  for (const surface of ['background', 'surface', 'surfaceMuted'] as const) {
    if (contrastRatio('#000000', theme.colors[surface]) < 4.5) {
      throw new Error(`Theme ${theme.id}: ${surface} is too dark, public themes are light`);
    }
  }
  const failing = failingPairs(theme.colors);
  if (failing.length > 0) {
    throw new Error(`Theme ${theme.id}: too little contrast (WCAG AA): ${failing.join(', ')}`);
  }
  for (const { name } of theme.blocks) {
    if (blockTypeOf(theme.id, name).length > BLOCK_TYPE_MAX) {
      throw new Error(`Theme ${theme.id}: the block name ${name} is too long`);
    }
  }
  return theme;
}

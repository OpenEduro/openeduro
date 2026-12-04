import { z } from 'zod';
import { formatNumber, numberSchema } from './grammars';
import { keyword, property } from './property-def';
import {
  colorSchema,
  formatColor,
  formatLength,
  lengthSchema,
  type Length,
  type LengthBounds,
} from './values';

/** Typography. A container's typography is inherited by the text inside it. */

export const FONT_SIZE_BOUNDS: LengthBounds = { px: [8, 200], rem: [0.5, 12.5] };
export const TEXT_ALIGNS = ['left', 'center', 'right', 'justify'] as const;
/**
 * Fonts the page already has, as fixed stacks: the theme's sans and mono fonts, the visitor's system font and a serif.
 * A creator's own fonts come with the Theme SDK (Phase 4).
 */
export const FONT_FAMILIES = {
  sans: 'var(--font-sans,system-ui,sans-serif)',
  mono: 'var(--font-mono,ui-monospace,monospace)',
  system: 'system-ui,sans-serif',
  serif: 'Georgia,"Times New Roman",serif',
} as const;
export type FontFamily = keyof typeof FONT_FAMILIES;
export const FONT_FAMILY_NAMES = Object.keys(FONT_FAMILIES) as [FontFamily, ...FontFamily[]];
export const FONT_WEIGHT_RANGE = [100, 900] as const;
export const FONT_STYLES = ['normal', 'italic'] as const;
/** A unitless line height (a multiple of the font size), or a length. */
export const LINE_HEIGHT_RANGE = [0.5, 4] as const;
export const LINE_HEIGHT_BOUNDS: LengthBounds = { px: [0, 400], rem: [0, 25], em: [0, 25] };
export const LETTER_SPACING_BOUNDS: LengthBounds = { px: [-20, 100], em: [-1, 2], rem: [-1, 2] };
export const TEXT_TRANSFORMS = ['none', 'uppercase', 'lowercase', 'capitalize'] as const;
export const TEXT_DECORATION_LINES = ['none', 'underline', 'line-through', 'overline'] as const;
export const TEXT_DECORATION_STYLES = ['solid', 'double', 'dotted', 'dashed', 'wavy'] as const;
export const WHITE_SPACES = ['normal', 'nowrap', 'pre', 'pre-wrap', 'pre-line'] as const;
export const OVERFLOW_WRAPS = ['normal', 'break-word', 'anywhere'] as const;

export type LineHeight = number | Length;

export const TYPOGRAPHY_PROPERTIES = {
  fontFamily: property('font-family', z.enum(FONT_FAMILY_NAMES), (font) => FONT_FAMILIES[font]),
  fontSize: property('font-size', lengthSchema(FONT_SIZE_BOUNDS), formatLength),
  fontWeight: property('font-weight', numberSchema(...FONT_WEIGHT_RANGE, { step: 100 }), String),
  fontStyle: keyword('font-style', FONT_STYLES),
  lineHeight: property(
    'line-height',
    z.union([numberSchema(...LINE_HEIGHT_RANGE), lengthSchema(LINE_HEIGHT_BOUNDS)]),
    (height: LineHeight) =>
      typeof height === 'number' ? formatNumber(height) : formatLength(height),
  ),
  letterSpacing: property('letter-spacing', lengthSchema(LETTER_SPACING_BOUNDS), formatLength),
  textAlign: keyword('text-align', TEXT_ALIGNS),
  textTransform: keyword('text-transform', TEXT_TRANSFORMS),
  textDecorationLine: keyword('text-decoration-line', TEXT_DECORATION_LINES),
  textDecorationStyle: keyword('text-decoration-style', TEXT_DECORATION_STYLES),
  textDecorationColor: property('text-decoration-color', colorSchema, formatColor),
  whiteSpace: keyword('white-space', WHITE_SPACES),
  overflowWrap: keyword('overflow-wrap', OVERFLOW_WRAPS),
  color: property('color', colorSchema, formatColor),
};

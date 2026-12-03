import { z } from 'zod';
import { TABLE_LIMITS } from '../page-content';
import {
  colorSchema,
  formatColor,
  formatLength,
  formatSides,
  lengthSchema,
  sidesSchema,
  type Length,
  type LengthBounds,
} from './values';

/** What a value writes: a declaration on the block itself (`part` empty) or on one of its parts. */
export interface StyleRule {
  /** A selector inside the block, built from fixed text and numbers only. */
  part: string;
  declaration: string;
}

interface PropertyDef<T> {
  schema: z.ZodType<T>;
  rules: (value: T) => StyleRule[];
}

/** A property of the block itself: one CSS property. */
const property = <T>(
  css: string,
  schema: z.ZodType<T>,
  format: (value: T) => string,
): PropertyDef<T> => ({
  schema,
  rules: (value) => [{ part: '', declaration: `${css}:${format(value)}` }],
});

type Size = Length | null;

/**
 * Sizes of a block's parts by position (a table's columns or rows), automatic where none is set. A device that sets
 * them sets all of them, so a size left out is written as automatic rather than inherited from a bigger device.
 */
const partSizes = (
  css: string,
  bounds: LengthBounds,
  max: number,
  part: (index: number) => string,
): PropertyDef<Size[]> => ({
  schema: z.array(lengthSchema(bounds).nullable()).max(max),
  rules: (sizes) =>
    sizes.map((size, index) => ({
      part: part(index),
      declaration: `${css}:${size ? formatLength(size) : 'auto'}`,
    })),
});

/** Ranges of the length properties, shared by their schemas and the editor's fields. */
export const FONT_SIZE_BOUNDS: LengthBounds = { px: [8, 200], rem: [0.5, 12.5] };
export const PADDING_BOUNDS: LengthBounds = { px: [0, 400], '%': [0, 50], rem: [0, 25] };
export const GRID_COLUMNS = { min: 1, max: 12 } as const;
export const TEXT_ALIGNS = ['left', 'center', 'right', 'justify'] as const;
export const DISPLAYS = ['none', 'block', 'flex', 'grid', 'inline', 'inline-block'] as const;
export const GAP_BOUNDS: LengthBounds = { px: [0, 200], '%': [0, 50], rem: [0, 12.5] };
export const FLEX_DIRECTIONS = ['row', 'row-reverse', 'column', 'column-reverse'] as const;
export const FLEX_WRAPS = ['nowrap', 'wrap', 'wrap-reverse'] as const;
export const JUSTIFY_CONTENTS = [
  'flex-start',
  'center',
  'flex-end',
  'space-between',
  'space-around',
  'space-evenly',
] as const;
export const ALIGN_ITEMS = ['stretch', 'flex-start', 'center', 'flex-end', 'baseline'] as const;
export const COLUMN_WIDTH_BOUNDS: LengthBounds = { '%': [1, 100] };
export const ROW_HEIGHT_BOUNDS: LengthBounds = { px: [16, 1000] };

/**
 * The style properties a block can carry (PLAN 1.10, ADR 0020), in the order the stylesheet writes them. B1 has the
 * prototype's controls plus colours and hiding; the panel of stage B3 adds the other groups here.
 */
export const PROPERTIES = {
  fontSize: property('font-size', lengthSchema(FONT_SIZE_BOUNDS), formatLength),
  textAlign: property('text-align', z.enum(TEXT_ALIGNS), (align) => align),
  padding: property('padding', sidesSchema(PADDING_BOUNDS), formatSides),
  gridColumns: property(
    'grid-template-columns',
    z.number().int().min(GRID_COLUMNS.min).max(GRID_COLUMNS.max),
    (count) => `repeat(${count}, minmax(0, 1fr))`,
  ),
  color: property('color', colorSchema, formatColor),
  backgroundColor: property('background-color', colorSchema, formatColor),
  display: property('display', z.enum(DISPLAYS), (display) => display),
  // Layout of a container's children (B2); a child's own size comes with the size group (B3).
  flexDirection: property('flex-direction', z.enum(FLEX_DIRECTIONS), (direction) => direction),
  flexWrap: property('flex-wrap', z.enum(FLEX_WRAPS), (wrap) => wrap),
  justifyContent: property('justify-content', z.enum(JUSTIFY_CONTENTS), (justify) => justify),
  alignItems: property('align-items', z.enum(ALIGN_ITEMS), (align) => align),
  gap: property('gap', lengthSchema(GAP_BOUNDS), formatLength),
  // A table's columns (every cell at that position) and rows (marked `data-oe-row` by the table block).
  columnWidths: partSizes(
    'width',
    COLUMN_WIDTH_BOUNDS,
    TABLE_LIMITS.columns,
    (index) => `tr>:nth-child(${index + 1})`,
  ),
  rowHeights: partSizes(
    'height',
    ROW_HEIGHT_BOUNDS,
    TABLE_LIMITS.rows,
    (index) => `[data-oe-row="${index}"]`,
  ),
};

export type PropertyName = keyof typeof PROPERTIES;

/** Sizes of a table's parts: the look of the parts themselves, kept in the normal look only (no hover widths). */
export const NORMAL_ONLY_PROPERTIES: ReadonlySet<PropertyName> = new Set([
  'columnWidths',
  'rowHeights',
]);
export type PropertyValue<P extends PropertyName> =
  (typeof PROPERTIES)[P] extends PropertyDef<infer T> ? T : never;
export const PROPERTY_NAMES = Object.keys(PROPERTIES) as PropertyName[];

const DEFINITIONS: { [P in PropertyName]: PropertyDef<PropertyValue<P>> } = PROPERTIES;

/** The rules a value writes, from a value its schema accepted. */
export function styleRules<P extends PropertyName>(name: P, value: PropertyValue<P>): StyleRule[] {
  const { rules }: PropertyDef<PropertyValue<P>> = DEFINITIONS[name];
  return rules(value);
}

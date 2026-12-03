import { z } from 'zod';
import {
  colorSchema,
  formatColor,
  formatLength,
  formatSides,
  lengthSchema,
  sidesSchema,
  type LengthBounds,
} from './values';

interface PropertyDef<T> {
  /** The CSS property it writes. */
  css: string;
  schema: z.ZodType<T>;
  format: (value: T) => string;
}

const property = <T>(
  css: string,
  schema: z.ZodType<T>,
  format: (value: T) => string,
): PropertyDef<T> => ({ css, schema, format });

/** Ranges of the length properties, shared by their schemas and the editor's fields. */
export const FONT_SIZE_BOUNDS: LengthBounds = { px: [8, 200], rem: [0.5, 12.5] };
export const PADDING_BOUNDS: LengthBounds = { px: [0, 400], '%': [0, 50], rem: [0, 25] };
export const GRID_COLUMNS = { min: 1, max: 12 } as const;
export const TEXT_ALIGNS = ['left', 'center', 'right', 'justify'] as const;
export const DISPLAYS = ['none', 'block', 'flex', 'grid', 'inline', 'inline-block'] as const;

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
};

export type PropertyName = keyof typeof PROPERTIES;
export type PropertyValue<P extends PropertyName> =
  (typeof PROPERTIES)[P] extends PropertyDef<infer T> ? T : never;
export const PROPERTY_NAMES = Object.keys(PROPERTIES) as PropertyName[];

const DEFINITIONS: { [P in PropertyName]: PropertyDef<PropertyValue<P>> } = PROPERTIES;

/** One declaration, e.g. `font-size:44px`, from a value its schema accepted. */
export function formatDeclaration<P extends PropertyName>(
  name: P,
  value: PropertyValue<P>,
): string {
  const { css, format }: PropertyDef<PropertyValue<P>> = DEFINITIONS[name];
  return `${css}:${format(value)}`;
}

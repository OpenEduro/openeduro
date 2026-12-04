import { z } from 'zod';
import { formatLength, lengthSchema, type Length, type LengthBounds } from './values';

/** What a value writes: a declaration on the block itself (`part` empty) or on one of its parts. */
export interface StyleRule {
  /** A selector inside the block, built from fixed text and numbers only. */
  part: string;
  declaration: string;
  /** Motion (a transition): written only for visitors who have not asked for reduced motion (WCAG 2.3.3). */
  motion?: true;
}

export interface PropertyDef<T> {
  schema: z.ZodType<T>;
  rules: (value: T) => StyleRule[];
}

/** A property of the block itself: one CSS property. */
export const property = <T>(
  css: string,
  schema: z.ZodType<T>,
  format: (value: T) => string,
): PropertyDef<T> => ({
  schema,
  rules: (value) => [{ part: '', declaration: `${css}:${format(value)}` }],
});

/** A property whose value is one of a list of CSS keywords, written as it is. */
export const keyword = <const T extends readonly [string, ...string[]]>(
  css: string,
  options: T,
): PropertyDef<T[number]> => property(css, z.enum(options), (value) => value);

/** A property that animates: like `property`, but kept from visitors who asked for reduced motion. */
export const motionProperty = <T>(
  css: string,
  schema: z.ZodType<T>,
  format: (value: T) => string,
): PropertyDef<T> => ({
  schema,
  rules: (value) => [{ part: '', declaration: `${css}:${format(value)}`, motion: true }],
});

type Size = Length | null;

/**
 * Sizes of a block's parts by position (a table's columns or rows), automatic where none is set. A device that sets
 * them sets all of them, so a size left out is written as automatic rather than inherited from a bigger device.
 */
export const partSizes = (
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

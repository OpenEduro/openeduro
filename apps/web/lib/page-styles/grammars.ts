import { z } from 'zod';
import {
  SIDES,
  colorSchema,
  formatColor,
  formatLength,
  lengthSchema,
  type Color,
  type Length,
  type LengthBounds,
} from './values';

/**
 * The value grammars of the style panel (PLAN 1.10 B3, ADR 0024), beside B1's lengths, sides and colours
 * (`values.ts`, ADR 0020). Each is a schema that accepts structured values within bounds only, and a formatter that
 * writes CSS from an accepted value: no grammar takes text, so stored text never becomes CSS, and none takes a URL.
 */

/** Numbers are written rounded to four decimals, never in exponent notation (the bounds keep them small). */
export const formatNumber = (value: number): string => String(Number(value.toFixed(4)));

export function numberSchema(
  min: number,
  max: number,
  { integer = false, step }: { integer?: boolean; step?: number } = {},
): z.ZodType<number> {
  const number = z.number().min(min).max(max);
  if (step !== undefined) return number.multipleOf(step);
  return integer ? number.int() : number;
}

/** A length within bounds, or one of a property's keywords (`auto`, `none`). */
export function lengthOrSchema<const K extends string>(
  bounds: LengthBounds,
  keywords: readonly [K, ...K[]],
): z.ZodType<Length | K> {
  return z.union([lengthSchema(bounds), z.enum(keywords)]);
}

export const formatLengthOr = (value: Length | string): string =>
  typeof value === 'string' ? value : formatLength(value);

export interface SidesOf<T> {
  top: T;
  right: T;
  bottom: T;
  left: T;
}

/** Four sides of any value (a margin's sides may be `auto` or negative). */
export function sidesOfSchema<T>(side: z.ZodType<T>): z.ZodType<SidesOf<T>> {
  return z.strictObject({ top: side, right: side, bottom: side, left: side });
}

export const formatSidesOf =
  <T>(format: (value: T) => string) =>
  (sides: SidesOf<T>): string =>
    SIDES.map((side) => format(sides[side])).join(' ');

export const CORNERS = ['topLeft', 'topRight', 'bottomRight', 'bottomLeft'] as const;
export type Corners = Record<(typeof CORNERS)[number], Length>;

export function cornersSchema(bounds: LengthBounds): z.ZodType<Corners> {
  const corner = lengthSchema(bounds);
  return z.strictObject({
    topLeft: corner,
    topRight: corner,
    bottomRight: corner,
    bottomLeft: corner,
  });
}

export const formatCorners = (corners: Corners): string =>
  CORNERS.map((corner) => formatLength(corners[corner])).join(' ');

/** One gap for rows and columns, or a gap of each. */
export type Gap = Length | { row: Length; column: Length };

export function gapSchema(bounds: LengthBounds): z.ZodType<Gap> {
  const length = lengthSchema(bounds);
  return z.union([length, z.strictObject({ row: length, column: length })]);
}

export const formatGap = (gap: Gap): string =>
  'row' in gap ? `${formatLength(gap.row)} ${formatLength(gap.column)}` : formatLength(gap);

export type AspectRatio = 'auto' | { width: number; height: number };

const RATIO_SIDE = numberSchema(1, 100);
export const aspectRatioSchema: z.ZodType<AspectRatio> = z.union([
  z.literal('auto'),
  z.strictObject({ width: RATIO_SIDE, height: RATIO_SIDE }),
]);

export const formatAspectRatio = (ratio: AspectRatio): string =>
  ratio === 'auto' ? 'auto' : `${formatNumber(ratio.width)}/${formatNumber(ratio.height)}`;

/** Shadows are written in pixels: their offsets, blur and spread. */
export const SHADOW_OFFSET_BOUNDS: LengthBounds = { px: [-200, 200] };
export const SHADOW_BLUR_BOUNDS: LengthBounds = { px: [0, 200] };
export const MAX_SHADOWS = 4;

export interface TextShadow {
  x: Length;
  y: Length;
  blur: Length;
  color: Color;
}
export interface Shadow extends TextShadow {
  spread: Length;
  inset: boolean;
}

const textShadowItem = z.strictObject({
  x: lengthSchema(SHADOW_OFFSET_BOUNDS),
  y: lengthSchema(SHADOW_OFFSET_BOUNDS),
  blur: lengthSchema(SHADOW_BLUR_BOUNDS),
  color: colorSchema,
});

export const textShadowSchema: z.ZodType<TextShadow[]> = z.array(textShadowItem).max(MAX_SHADOWS);
export const boxShadowSchema: z.ZodType<Shadow[]> = z
  .array(textShadowItem.extend({ spread: lengthSchema(SHADOW_OFFSET_BOUNDS), inset: z.boolean() }))
  .max(MAX_SHADOWS);

const shadowList =
  <T>(format: (shadow: T) => string) =>
  (shadows: readonly T[]): string =>
    shadows.length === 0 ? 'none' : shadows.map(format).join(',');

export const formatTextShadow = shadowList<TextShadow>(
  ({ x, y, blur, color }) =>
    `${formatLength(x)} ${formatLength(y)} ${formatLength(blur)} ${formatColor(color)}`,
);
export const formatBoxShadow = shadowList<Shadow>(
  ({ x, y, blur, spread, color, inset }) =>
    `${inset ? 'inset ' : ''}${formatLength(x)} ${formatLength(y)} ${formatLength(blur)} ${formatLength(spread)} ${formatColor(color)}`,
);

/** The filter functions in the order they are written, each with its CSS name, unit and range. */
export const FILTER_FUNCTIONS = {
  blur: { css: 'blur', unit: 'px', range: [0, 100] },
  brightness: { css: 'brightness', unit: '%', range: [0, 300] },
  contrast: { css: 'contrast', unit: '%', range: [0, 300] },
  grayscale: { css: 'grayscale', unit: '%', range: [0, 100] },
  hueRotate: { css: 'hue-rotate', unit: 'deg', range: [-360, 360] },
  invert: { css: 'invert', unit: '%', range: [0, 100] },
  saturate: { css: 'saturate', unit: '%', range: [0, 300] },
  sepia: { css: 'sepia', unit: '%', range: [0, 100] },
} as const satisfies Record<
  string,
  { css: string; unit: string; range: readonly [number, number] }
>;
export type FilterFunction = keyof typeof FILTER_FUNCTIONS;
export const FILTER_NAMES = Object.keys(FILTER_FUNCTIONS) as FilterFunction[];
export type Filter = Partial<Record<FilterFunction, number>>;

export const filterSchema: z.ZodType<Filter> = z.strictObject(
  Object.fromEntries(
    FILTER_NAMES.map((name) => {
      const [min, max] = FILTER_FUNCTIONS[name].range;
      return [name, numberSchema(min, max).optional()];
    }),
  ) as Record<FilterFunction, z.ZodOptional<z.ZodType<number>>>,
);

export function formatFilter(filter: Filter): string {
  const functions = FILTER_NAMES.flatMap((name) => {
    const value = filter[name];
    if (value === undefined) return [];
    const { css, unit } = FILTER_FUNCTIONS[name];
    return [`${css}(${formatNumber(value)}${unit})`];
  });
  return functions.length === 0 ? 'none' : functions.join(' ');
}

export const TRANSLATE_BOUNDS: LengthBounds = {
  px: [-2000, 2000],
  '%': [-200, 200],
  rem: [-125, 125],
};
export const ROTATE_RANGE = [-360, 360] as const;
export const SCALE_RANGE = [0, 5] as const;
export const SKEW_RANGE = [-89, 89] as const;

export interface Transform {
  translateX?: Length;
  translateY?: Length;
  rotate?: number;
  scaleX?: number;
  scaleY?: number;
  skewX?: number;
  skewY?: number;
}
/** The transform functions in the order they are written. */
export const TRANSFORM_FUNCTIONS = [
  'translateX',
  'translateY',
  'rotate',
  'scaleX',
  'scaleY',
  'skewX',
  'skewY',
] as const satisfies readonly (keyof Transform)[];
export type TransformFunction = (typeof TRANSFORM_FUNCTIONS)[number];

export const transformSchema: z.ZodType<Transform> = z.strictObject({
  translateX: lengthSchema(TRANSLATE_BOUNDS).optional(),
  translateY: lengthSchema(TRANSLATE_BOUNDS).optional(),
  rotate: numberSchema(...ROTATE_RANGE).optional(),
  scaleX: numberSchema(...SCALE_RANGE).optional(),
  scaleY: numberSchema(...SCALE_RANGE).optional(),
  skewX: numberSchema(...SKEW_RANGE).optional(),
  skewY: numberSchema(...SKEW_RANGE).optional(),
});

function transformFunction(name: TransformFunction, transform: Transform): string | null {
  switch (name) {
    case 'translateX':
    case 'translateY': {
      const length = transform[name];
      return length ? `${name}(${formatLength(length)})` : null;
    }
    case 'rotate':
    case 'skewX':
    case 'skewY': {
      const angle = transform[name];
      return angle === undefined ? null : `${name}(${formatNumber(angle)}deg)`;
    }
    case 'scaleX':
    case 'scaleY': {
      const scale = transform[name];
      return scale === undefined ? null : `${name}(${formatNumber(scale)})`;
    }
  }
}

export function formatTransform(transform: Transform): string {
  const functions = TRANSFORM_FUNCTIONS.flatMap((name) => transformFunction(name, transform) ?? []);
  return functions.length === 0 ? 'none' : functions.join(' ');
}

/** What a transition may animate: properties the panel sets that a browser animates cheaply or often. */
export const TRANSITION_PROPERTIES = [
  'all',
  'opacity',
  'transform',
  'color',
  'background-color',
  'border-color',
  'box-shadow',
  'filter',
] as const;
export const EASINGS = ['ease', 'linear', 'ease-in', 'ease-out', 'ease-in-out'] as const;
export const TIME_RANGE = [0, 10_000] as const;
export const MAX_TRANSITIONS = 4;

export interface Transition {
  property: (typeof TRANSITION_PROPERTIES)[number];
  /** Milliseconds. */
  duration: number;
  easing: (typeof EASINGS)[number];
  /** Milliseconds. */
  delay: number;
}

const milliseconds = numberSchema(...TIME_RANGE, { integer: true });
export const transitionSchema: z.ZodType<Transition[]> = z
  .array(
    z.strictObject({
      property: z.enum(TRANSITION_PROPERTIES),
      duration: milliseconds,
      easing: z.enum(EASINGS),
      delay: milliseconds,
    }),
  )
  .max(MAX_TRANSITIONS);

export const formatTransition = (transitions: readonly Transition[]): string =>
  transitions.length === 0
    ? 'none'
    : transitions
        .map(
          ({ property, duration, easing, delay }) =>
            `${property} ${duration}ms ${easing} ${delay}ms`,
        )
        .join(',');

export const GRADIENT_KINDS = ['linear', 'radial'] as const;
export const GRADIENT_STOPS = { min: 2, max: 5 } as const;

export interface GradientStop {
  color: Color;
  /** Percent along the gradient. */
  position: number;
}
export interface Gradient {
  kind: (typeof GRADIENT_KINDS)[number];
  /** Degrees; a radial gradient ignores it and keeps it for when it is made linear again. */
  angle: number;
  stops: GradientStop[];
}

export const gradientSchema: z.ZodType<Gradient> = z.strictObject({
  kind: z.enum(GRADIENT_KINDS),
  angle: numberSchema(0, 360),
  stops: z
    .array(z.strictObject({ color: colorSchema, position: numberSchema(0, 100) }))
    .min(GRADIENT_STOPS.min)
    .max(GRADIENT_STOPS.max),
});

export function formatGradient({ kind, angle, stops }: Gradient): string {
  const list = stops
    .map(({ color, position }) => `${formatColor(color)} ${formatNumber(position)}%`)
    .join(',');
  return kind === 'linear'
    ? `linear-gradient(${formatNumber(angle)}deg,${list})`
    : `radial-gradient(circle,${list})`;
}

/** A typed length is short; a longer text is not read. */
const MAX_LENGTH_TEXT = 32;
const LENGTH_TEXT = /^(-?(?:\d+(?:\.\d+)?|\.\d+))\s*(px|%|rem|em|vw|vh)?$/;

/**
 * A length or keyword typed by hand, as the browser's developer tools take it: a bare number is pixels (or the
 * first unit allowed when pixels are not), a comma may stand for the decimal point. Undefined when it is not an
 * allowed value.
 */
export function parseLengthText<K extends string>(
  text: string,
  bounds: LengthBounds,
  keywords: readonly K[],
): Length | K | undefined {
  const typed = text.trim().toLowerCase();
  if (typed.length > MAX_LENGTH_TEXT) return undefined;
  const keyword = keywords.find((option) => option === typed);
  if (keyword !== undefined) return keyword;
  const match = LENGTH_TEXT.exec(typed.replace(',', '.'));
  if (!match) return undefined;
  const units = Object.keys(bounds) as Length['unit'][];
  const unit = (match[2] as Length['unit'] | undefined) ?? (bounds.px ? 'px' : units[0]);
  const range = unit === undefined ? undefined : bounds[unit];
  const value = Number(match[1]);
  if (unit === undefined || range === undefined || value < range[0] || value > range[1]) {
    return undefined;
  }
  return { value, unit };
}

/** A length as it is typed: pixels as a bare number, other units with their unit. */
export const lengthText = (value: Length | string): string =>
  typeof value === 'string'
    ? value
    : value.unit === 'px'
      ? formatNumber(value.value)
      : `${formatNumber(value.value)}${value.unit}`;

/** A length changed by a step (the arrow keys), kept within its unit's range. */
export function stepLength(length: Length, delta: number, bounds: LengthBounds): Length {
  const [min, max] = bounds[length.unit] ?? [length.value, length.value];
  const value = Number((length.value + delta).toFixed(4));
  return { value: Math.min(max, Math.max(min, value)), unit: length.unit };
}

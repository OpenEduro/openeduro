import { palettes } from '@openeduro/design-tokens';
import { z } from 'zod';

/**
 * The value grammars of page styles (PLAN 1.10, ADR 0020). A stored value reaches the stylesheet only after its
 * schema accepted it and its formatter wrote it, so stored text never becomes CSS.
 */

export const LENGTH_UNITS = ['px', '%', 'rem', 'em', 'vw', 'vh'] as const;
export type LengthUnit = (typeof LENGTH_UNITS)[number];
export interface Length {
  value: number;
  unit: LengthUnit;
}
/** The units a property allows, each with its own range. */
export type LengthBounds = Partial<Record<LengthUnit, readonly [min: number, max: number]>>;

export function lengthSchema(bounds: LengthBounds): z.ZodType<Length> {
  return z
    .strictObject({ value: z.number(), unit: z.enum(LENGTH_UNITS) })
    .refine(({ value, unit }) => {
      const range = bounds[unit];
      return range !== undefined && value >= range[0] && value <= range[1];
    });
}

/** Rounded to four decimals, so a computed 0.30000000000000004 is written as 0.3; the bounds keep exponents out. */
export const formatLength = ({ value, unit }: Length): string =>
  `${Number(value.toFixed(4))}${unit}`;

export interface Sides {
  top: Length;
  right: Length;
  bottom: Length;
  left: Length;
}
export const SIDES = ['top', 'right', 'bottom', 'left'] as const;

export function sidesSchema(bounds: LengthBounds): z.ZodType<Sides> {
  const side = lengthSchema(bounds);
  return z.strictObject({ top: side, right: side, bottom: side, left: side });
}

export const formatSides = (sides: Sides): string =>
  SIDES.map((side) => formatLength(sides[side])).join(' ');

/** Theme colours a creator may pick; `textMuted` is never used for text (design system). */
export const COLOR_TOKENS = [
  'primary',
  'primaryHover',
  'primaryActive',
  'primaryForeground',
  'textPrimary',
  'textSecondary',
  'background',
  'surface',
  'surfaceMuted',
  'accent',
  'accentForeground',
  'border',
] as const;
export type ColorToken = (typeof COLOR_TOKENS)[number];
/** `#RGB`, `#RRGGBB` or `#RRGGBBAA`, or a theme colour. */
export type Color = string | { token: ColorToken };

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

export const colorSchema: z.ZodType<Color> = z.union([
  z.string().regex(HEX),
  z.strictObject({ token: z.enum(COLOR_TOKENS) }),
]);

const toKebab = (name: string) => name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

export const formatColor = (color: Color): string =>
  typeof color === 'string' ? color.toLowerCase() : `var(--${toKebab(color.token)})`;

export type Theme = keyof typeof palettes;
/** The colours tokens stand for: the design system's light or dark ones, or a public theme's own (ADR 0040). */
export type ThemePalette = Theme | Readonly<Record<ColorToken, string>>;

/**
 * The `#RRGGBB` of an opaque colour in a theme, for the contrast check; a theme colour differs between the light
 * and the dark theme, and a see-through colour cannot be judged alone.
 */
export function colorHex(color: Color, theme: ThemePalette = 'light'): string | undefined {
  if (typeof color !== 'string')
    return (typeof theme === 'string' ? palettes[theme] : theme)[color.token];
  const hex = color.toLowerCase();
  if (hex.length === 4) return `#${[...hex.slice(1)].map((digit) => digit + digit).join('')}`;
  return hex.length === 7 ? hex : undefined;
}

/**
 * A colour as the browser's colour picker takes it (`#rrggbb`): a theme colour as its HEX, a colour with
 * transparency without it, and black for no colour.
 */
export function colorPickerValue(color: Color | undefined, theme: ThemePalette = 'light'): string {
  if (color === undefined) return '#000000';
  if (typeof color === 'string' && color.length === 9)
    return colorHex(color.slice(0, 7)) ?? '#000000';
  return colorHex(color, theme) ?? '#000000';
}

const byte = (value: number) =>
  Math.round(Math.min(255, Math.max(0, value)))
    .toString(16)
    .padStart(2, '0');

/** An alpha written as `0.5` or `50%`; undefined when it is out of range. */
function alpha(text: string | undefined): number | undefined {
  if (text === undefined) return 1;
  const value = text.endsWith('%') ? Number(text.slice(0, -1)) / 100 : Number(text);
  return Number.isFinite(value) && value >= 0 && value <= 1 ? value : undefined;
}

function rgbHex(red: number, green: number, blue: number, opacity: number): string {
  return `#${byte(red)}${byte(green)}${byte(blue)}${opacity === 1 ? '' : byte(opacity * 255)}`;
}

/** A typed colour is short; a longer text is not read, so no pasted text can make the patterns below slow. */
const MAX_COLOR_INPUT = 64;
const SEPARATOR = String.raw`(?:\s*,\s*|\s+)`;
const ALPHA = String.raw`(?:\s*[,/]\s*([\d.]+%?))?`;
const RGB = new RegExp(
  String.raw`^rgba?\(\s*(\d{1,3})${SEPARATOR}(\d{1,3})${SEPARATOR}(\d{1,3})${ALPHA}\s*\)$`,
  'i',
);
const HSL = new RegExp(
  String.raw`^hsla?\(\s*([\d.]+)(?:deg)?${SEPARATOR}([\d.]+)%${SEPARATOR}([\d.]+)%${ALPHA}\s*\)$`,
  'i',
);

function hslToRgb(hue: number, saturation: number, lightness: number): [number, number, number] {
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const sector = (hue % 360) / 60;
  const second = chroma * (1 - Math.abs((sector % 2) - 1));
  const [r, g, b] =
    sector < 1
      ? [chroma, second, 0]
      : sector < 2
        ? [second, chroma, 0]
        : sector < 3
          ? [0, chroma, second]
          : sector < 4
            ? [0, second, chroma]
            : sector < 5
              ? [second, 0, chroma]
              : [chroma, 0, second];
  const lift = lightness - chroma / 2;
  return [(r + lift) * 255, (g + lift) * 255, (b + lift) * 255];
}

/**
 * A colour typed in the editor (hex, `rgb()` or `hsl()`), as the hex that is stored. Anything else is not read,
 * so the field can say so instead of storing it.
 */
export function parseColorInput(text: string): string | undefined {
  const typed = text.trim();
  if (typed.length > MAX_COLOR_INPUT) return undefined;
  const hex = readColor(typed);
  // Whatever was read, only a valid hex is ever given back.
  return hex !== undefined && HEX.test(hex) ? hex : undefined;
}

function readColor(typed: string): string | undefined {
  if (HEX.test(typed)) return colorHex(typed) ?? typed.toLowerCase();
  const rgb = RGB.exec(typed);
  if (rgb) {
    const channels = [rgb[1], rgb[2], rgb[3]].map(Number);
    const opacity = alpha(rgb[4]);
    if (opacity === undefined || channels.some((channel) => channel > 255)) return undefined;
    const [red = 0, green = 0, blue = 0] = channels;
    return rgbHex(red, green, blue, opacity);
  }
  const hsl = HSL.exec(typed);
  if (hsl) {
    const [hue, saturation, lightness] = [hsl[1], hsl[2], hsl[3]].map(Number);
    const opacity = alpha(hsl[4]);
    if (
      opacity === undefined ||
      hue === undefined ||
      saturation === undefined ||
      lightness === undefined ||
      ![hue, saturation, lightness].every(Number.isFinite) ||
      saturation > 100 ||
      lightness > 100
    ) {
      return undefined;
    }
    return rgbHex(...hslToRgb(hue, saturation / 100, lightness / 100), opacity);
  }
  return undefined;
}

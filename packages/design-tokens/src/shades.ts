import { contrastRatio } from './tokens';

/** Shades of a creator's colour that keep WCAG AA: the student area's brand (ADR 0028) and public themes (ADR 0040). */

export type Rgb = readonly [number, number, number];

export const WHITE: Rgb = [255, 255, 255];
export const BLACK: Rgb = [0, 0, 0];
/** WCAG 2.2 AA for normal text. */
const TEXT_CONTRAST = 4.5;
/** How far each step moves a colour towards black or white while looking for enough contrast. */
const STEP = 0.04;

export function rgbOf(hex: string): Rgb {
  const channel = (offset: number) => Number.parseInt(hex.slice(offset, offset + 2), 16);
  return [channel(1), channel(3), channel(5)];
}

export function hexOf([red, green, blue]: Rgb): string {
  const part = (value: number) => Math.round(value).toString(16).padStart(2, '0');
  return `#${part(red)}${part(green)}${part(blue)}`.toUpperCase();
}

/** `from` moved `amount` (0–1) of the way towards `to`. */
export function mix(from: Rgb, to: Rgb, amount: number): Rgb {
  const step = (a: number, b: number) => a + (b - a) * amount;
  return [step(from[0], to[0]), step(from[1], to[1]), step(from[2], to[2])];
}

/** The first shade of `color` towards `target` with at least 4.5:1 against every one of `others`. */
export function readableShade(color: Rgb, target: Rgb, others: readonly string[]): Rgb {
  for (let amount = 0; amount < 1; amount += STEP) {
    const shade = mix(color, target, amount);
    if (others.every((other) => contrastRatio(hexOf(shade), other) >= TEXT_CONTRAST)) return shade;
  }
  return target;
}

import { contrastRatio, palettes, type Palette } from '@openeduro/design-tokens';

// The creator's brand colour in the student area (CLAUDE.md, UI rules; ADR 0028). The colour is saved with at least
// 4.5:1 contrast to white text (onboarding, step "Marka"), which is enough for buttons in light mode; text in the
// colour, its tint and dark mode need shades of it that keep WCAG AA against the design system's surfaces. The
// student area's wrapper sets these as `--brand-*` variables and `app/learn/student-area.css` maps them onto the
// `primary`, `accent` and `ring` tokens in each colour scheme.

type Rgb = readonly [number, number, number];

const HEX = /^#[0-9a-f]{6}$/i;
const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];
/** WCAG 2.2 AA for normal text. */
const TEXT_CONTRAST = 4.5;
/** How far each step moves a colour towards black or white while looking for enough contrast. */
const STEP = 0.04;
const HOVER_SHADE = 0.15;
const LIGHT_TINT = 0.9;
const DARK_TINT = 0.7;

function token(palette: Palette, name: string): string {
  const value = palette[name];
  if (!value) throw new Error(`Missing colour token ${name}`);
  return value;
}

function rgbOf(hex: string): Rgb {
  const channel = (offset: number) => Number.parseInt(hex.slice(offset, offset + 2), 16);
  return [channel(1), channel(3), channel(5)];
}

function hexOf([red, green, blue]: Rgb): string {
  const part = (value: number) => Math.round(value).toString(16).padStart(2, '0');
  return `#${part(red)}${part(green)}${part(blue)}`.toUpperCase();
}

/** `from` moved `amount` (0–1) of the way towards `to`. */
function mix(from: Rgb, to: Rgb, amount: number): Rgb {
  const step = (a: number, b: number) => a + (b - a) * amount;
  return [step(from[0], to[0]), step(from[1], to[1]), step(from[2], to[2])];
}

/** The first shade of `color` towards `target` with at least 4.5:1 against every one of `others`. */
function readableShade(color: Rgb, target: Rgb, others: readonly string[]): Rgb {
  for (let amount = 0; amount < 1; amount += STEP) {
    const shade = mix(color, target, amount);
    if (others.every((other) => contrastRatio(hexOf(shade), other) >= TEXT_CONTRAST)) return shade;
  }
  return target;
}

const light = palettes.light;
const dark = palettes.dark;

/** Where the brand colour is text or a focus ring: the page, its cards and muted panels, and the text on it. */
const lightSurroundings = ['background', 'surface', 'surfaceMuted', 'primaryForeground'].map(
  (name) => token(light, name),
);
const darkSurroundings = [
  'background',
  'surface',
  'surfaceMuted',
  'surfaceElevated',
  'primaryForeground',
].map((name) => token(dark, name));

/** The `--brand-*` variables of a brand colour (#RRGGBB), or null without a valid colour (the default tokens stay). */
export function brandVariables(brandColor: string | null): Record<string, string> | null {
  if (!brandColor || !HEX.test(brandColor)) return null;
  const brand = rgbOf(brandColor);
  // Light: the colour itself, darkened only when it would be too pale for text on the page.
  const lightPrimary = readableShade(brand, BLACK, lightSurroundings);
  const lightAccent = mix(brand, WHITE, LIGHT_TINT);
  // Dark: a lighter shade with dark text on it, like the design system's own dark primary.
  const darkPrimary = readableShade(brand, WHITE, darkSurroundings);
  const darkAccent = mix(brand, rgbOf(token(dark, 'surface')), DARK_TINT);
  return {
    '--brand-primary': hexOf(lightPrimary),
    '--brand-primary-hover': hexOf(mix(lightPrimary, BLACK, HOVER_SHADE)),
    '--brand-primary-foreground': token(light, 'primaryForeground'),
    '--brand-accent': hexOf(lightAccent),
    '--brand-accent-foreground': hexOf(readableShade(lightPrimary, BLACK, [hexOf(lightAccent)])),
    '--brand-dark-primary': hexOf(darkPrimary),
    '--brand-dark-primary-hover': hexOf(mix(darkPrimary, WHITE, HOVER_SHADE)),
    '--brand-dark-primary-foreground': token(dark, 'primaryForeground'),
    '--brand-dark-accent': hexOf(darkAccent),
    '--brand-dark-accent-foreground': hexOf(readableShade(darkPrimary, WHITE, [hexOf(darkAccent)])),
  };
}

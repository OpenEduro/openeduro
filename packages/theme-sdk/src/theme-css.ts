import { BLACK, WHITE, hexOf, mix, readableShade, rgbOf } from '@openeduro/design-tokens';
import { THEME_FONTS, THEME_SHADOWS, type Theme, type ThemeColors } from './theme';

const HEX = /^#[0-9a-f]{6}$/i;
const HOVER_SHADE = 0.15;
const ACTIVE_SHADE = 0.3;
const TINT = 0.9;

/**
 * A theme's colours with the platform's brand colour as the primary one (ADR 0040), darkened only until it is readable
 * on the theme's surfaces; without a valid brand colour the theme's own.
 */
export function themeColors(theme: Pick<Theme, 'colors'>, brandColor: string | null): ThemeColors {
  const { colors } = theme;
  if (!brandColor || !HEX.test(brandColor)) return colors;
  const { background, surface, surfaceMuted } = colors;
  const white = hexOf(WHITE);
  const primary = readableShade(rgbOf(brandColor), BLACK, [
    background,
    surface,
    surfaceMuted,
    white,
  ]);
  const accent = hexOf(mix(rgbOf(brandColor), WHITE, TINT));
  return {
    ...colors,
    primary: hexOf(primary),
    primaryHover: hexOf(mix(primary, BLACK, HOVER_SHADE)),
    primaryActive: hexOf(mix(primary, BLACK, ACTIVE_SHADE)),
    primaryForeground: white,
    accent,
    accentForeground: hexOf(readableShade(primary, BLACK, [accent])),
    ring: hexOf(primary),
  };
}

const toKebab = (name: string) => name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

/**
 * A theme as CSS variables on the page's own element, so nothing outside the page changes (ADR 0026, 0040). The page's
 * compiled stylesheet uses the same variables, so a published page follows a change of theme at once. Every value was
 * checked by `defineTheme`. The page's look has no specificity: the creator's styles and CSS win over it.
 */
export function themeCss(theme: Theme, brandColor: string | null): string {
  const variables = [
    'color-scheme:light',
    ...Object.entries(themeColors(theme, brandColor)).map(
      ([name, value]) => `--${toKebab(name)}:${value}`,
    ),
    `--font-sans:${THEME_FONTS[theme.fonts.body]}`,
    `--oe-heading-font:${THEME_FONTS[theme.fonts.heading]}`,
    ...Object.entries(theme.radius).map(([name, value]) => `--radius-${name}:${value}px`),
    `--oe-space:${theme.space}px`,
    `--oe-button-shadow:${THEME_SHADOWS[theme.buttonShadow]}`,
  ].join(';');
  return (
    `.oe-page{${variables}}` +
    ':where(.oe-page){display:flow-root;min-height:100vh;background-color:var(--background);font-family:var(--font-sans)}'
  );
}

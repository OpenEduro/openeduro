import type { Theme } from './theme';
import { defaultTheme } from './themes/default';
import { minimalTheme } from './themes/minimal';
import { warmTheme } from './themes/warm';

export const DEFAULT_THEME_ID = defaultTheme.id;

/** The themes of this installation (ADR 0040). A self-hosted one adds its own package here and builds the app. */
export const installedThemes: readonly Theme[] = [defaultTheme, warmTheme, minimalTheme];

/** A platform's theme by its stored id; Default without one, or when it is no longer installed. */
export const themeOf = (id: string | null | undefined): Theme =>
  installedThemes.find((theme) => theme.id === id) ?? defaultTheme;

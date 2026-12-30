import type { EditorTheme } from '@openeduro/theme-sdk/builder/theme-context';
import { themeOf } from '@openeduro/theme-sdk/installed';
import { themeColors, themeCss } from '@openeduro/theme-sdk/theme-css';

/** A platform's theme with its brand colour (ADR 0040), as its pages and the builder show it. */
export function pageTheme(themeId: string, brandColor: string | null): EditorTheme {
  const theme = themeOf(themeId);
  return {
    id: theme.id,
    css: themeCss(theme, brandColor),
    colors: themeColors(theme, brandColor),
  };
}

/** The colour scheme a user picked on the account screen (PLAN 1.7); "system" follows the operating system. */
export const THEMES = ['system', 'light', 'dark'] as const;
export type Theme = (typeof THEMES)[number];

/** Kept in a cookie, so the first render already has the right colours (no flash). */
export const THEME_COOKIE = 'theme';

export function parseTheme(value: string | undefined): Theme {
  return THEMES.find((theme) => theme === value) ?? 'system';
}

/** The class on <html> that @openeduro/design-tokens reads; none for "system" (prefers-color-scheme). */
export function themeClass(theme: Theme): string {
  return theme === 'system' ? '' : theme;
}

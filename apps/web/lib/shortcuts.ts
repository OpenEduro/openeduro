/**
 * The "/" shortcut to the topbar search (mockup `SearchResults`, PLAN 1.7). A one-character shortcut must be possible
 * to turn off (WCAG 2.1.4): the account screen keeps the choice in this cookie, for this browser.
 */
export const SHORTCUTS_COOKIE = 'shortcuts';

export function shortcutsEnabled(value: string | undefined): boolean {
  return value !== 'off';
}

/** Where a typed "/" is text, not the shortcut. */
export function isTypingTarget(
  target: { tagName: string; isContentEditable: boolean } | null,
): boolean {
  if (!target) return false;
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}

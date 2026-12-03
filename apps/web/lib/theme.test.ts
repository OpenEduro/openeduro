import { describe, expect, it } from 'vitest';
import { parseTheme, themeClass } from './theme';

describe('theme (account screen, PLAN 1.7)', () => {
  it.each([
    ['dark', 'dark'],
    ['light', 'light'],
    ['system', 'system'],
    [undefined, 'system'],
    ['purple', 'system'],
  ])('reads the cookie %j as %s', (cookie, theme) => {
    expect(parseTheme(cookie)).toBe(theme);
  });

  it('sets the tokens class only when a scheme is forced', () => {
    expect(themeClass('dark')).toBe('dark');
    expect(themeClass('light')).toBe('light');
    expect(themeClass('system')).toBe('');
  });
});

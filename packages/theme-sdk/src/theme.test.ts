import { contrastRatio } from '@openeduro/design-tokens';
import { COLOR_TOKENS } from '@openeduro/page-document/styles/values';
import { describe, expect, it } from 'vitest';
import { DEFAULT_THEME_ID, installedThemes, themeOf } from './installed';
import { SDK_VERSION, defineTheme, type ThemeInput } from './theme';
import { themeColors, themeCss } from './theme-css';

// PLAN 4 "Theme SDK", ADR 0040.

const base = (): ThemeInput => structuredClone(themeOf(DEFAULT_THEME_ID)) as ThemeInput;

describe('defineTheme', () => {
  it('accepts a complete theme', () => {
    expect(defineTheme({ ...base(), id: 'mine' }).id).toBe('mine');
  });

  it.each([
    ['an id that is not a slug', { id: 'My Theme' }],
    ['a version that is not semver', { version: '1' }],
    ['another major SDK version', { sdk: `${Number(SDK_VERSION.split('.')[0]) + 1}.0.0` }],
  ])('refuses %s', (_, change) => {
    expect(() => defineTheme({ ...base(), ...change })).toThrow();
  });

  it('refuses a missing colour, an unknown one and a value that is not a colour', () => {
    const missing = Object.fromEntries(
      Object.entries(base().colors).filter(([name]) => name !== 'primary'),
    );
    expect(() => defineTheme({ ...base(), colors: missing as ThemeInput['colors'] })).toThrow();
    const extra = { ...base().colors, other: '#000000' };
    expect(() => defineTheme({ ...base(), colors: extra })).toThrow();
    const css = { ...base().colors, border: 'red;} body{display:none' };
    expect(() => defineTheme({ ...base(), colors: css })).toThrow();
  });

  it('refuses a dark theme: a brand colour is only ever darkened on it', () => {
    const colors = {
      ...base().colors,
      background: '#0B1120',
      surface: '#0B1120',
      surfaceMuted: '#111827',
      textPrimary: '#F8FAFC',
      textSecondary: '#CBD5E1',
      primary: '#A5B4FC',
      primaryHover: '#C7D2FE',
      primaryActive: '#E0E7FF',
      primaryForeground: '#0B1120',
      dangerForeground: '#FCA5A5',
      ring: '#A5B4FC',
      controlBorder: '#94A3B8',
      accent: '#1E293B',
      accentForeground: '#C7D2FE',
    };
    expect(() => defineTheme({ ...base(), colors })).toThrow(/light/);
  });

  it('refuses plain text unreadable on the accent colour', () => {
    const colors = { ...base().colors, accent: '#1E293B', accentForeground: '#FFFFFF' };
    expect(() => defineTheme({ ...base(), colors })).toThrow(/textPrimary on accent/);
  });

  it('refuses text below 4.5:1 and names the pair', () => {
    const colors = { ...base().colors, textSecondary: '#CBD5E1' };
    expect(() => defineTheme({ ...base(), colors })).toThrow(/textSecondary/);
  });
});

describe('the installed themes', () => {
  it('are Default, Warm and Minimal', () => {
    expect(installedThemes.map(({ id }) => id)).toEqual(['default', 'warm', 'minimal']);
  });

  it('fall back to Default for none or an unknown id', () => {
    expect(themeOf(null).id).toBe('default');
    expect(themeOf('gone').id).toBe('default');
    expect(themeOf('constructor').id).toBe('default');
  });
});

describe('themeColors', () => {
  it.each(installedThemes.map((theme) => [theme.id, theme] as const))(
    'keeps text readable in %s with any brand colour',
    (_, theme) => {
      for (const brand of ['#FACC15', '#FFFFFF', '#6D28D9', '#000000', '#EA580C']) {
        const colors = themeColors(theme, brand);
        for (const surface of ['background', 'surface', 'surfaceMuted'] as const) {
          expect(contrastRatio(colors.primary, colors[surface])).toBeGreaterThanOrEqual(4.5);
        }
        for (const fill of ['primary', 'primaryHover', 'primaryActive'] as const) {
          expect(contrastRatio(colors.primaryForeground, colors[fill])).toBeGreaterThanOrEqual(4.5);
        }
        expect(contrastRatio(colors.accentForeground, colors.accent)).toBeGreaterThanOrEqual(4.5);
      }
    },
  );

  it('keeps a readable brand colour as it is, and the theme without a valid one', () => {
    const warm = themeOf('warm');
    expect(themeColors(warm, '#6D28D9').primary).toBe('#6D28D9');
    expect(themeColors(warm, null)).toEqual(warm.colors);
    expect(themeColors(warm, 'red')).toEqual(warm.colors);
  });
});

describe('themeCss', () => {
  it('sets every colour a creator may pick, only inside the page', () => {
    const css = themeCss(themeOf('warm'), null);
    for (const token of COLOR_TOKENS) {
      const name = token.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
      expect(css).toContain(`--${name}:`);
    }
    expect(css).toContain('--primary:#C2410C');
    // A first block's margin stays inside the page's background.
    expect(css).toContain('display:flow-root');
    const selectors = [...css.matchAll(/([^{}]+)\{/g)].map((match) => match[1]);
    expect(selectors.every((selector) => selector?.includes('.oe-page'))).toBe(true);
  });
});

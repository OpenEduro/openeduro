import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  contrastRatio,
  NON_TEXT_PAIRS,
  palettes,
  TEXT_PAIRS,
  themeCss,
  tokensCss,
} from '../src/index';

const AA_TEXT = 4.5;

describe('design tokens (D-024, WCAG 2.2 AA)', () => {
  for (const mode of ['light', 'dark'] as const) {
    it.each(TEXT_PAIRS)(`${mode}: %s on %s has at least 4.5:1 contrast`, (text, background) => {
      const palette = palettes[mode];

      expect(contrastRatio(palette[text], palette[background])).toBeGreaterThanOrEqual(AA_TEXT);
    });
  }

  for (const mode of ['light', 'dark'] as const) {
    it.each(NON_TEXT_PAIRS)(
      `${mode}: %s against %s has at least 3:1 contrast`,
      (element, background) => {
        const palette = palettes[mode];

        expect(contrastRatio(palette[element], palette[background])).toBeGreaterThanOrEqual(3);
      },
    );
  }

  it('defines the same tokens in light and dark mode', () => {
    expect(Object.keys(palettes.dark).sort()).toEqual(Object.keys(palettes.light).sort());
  });

  it('puts the radii into the Tailwind theme', () => {
    expect(themeCss()).toContain('--radius-md: 8px;');
  });

  it('computes the WCAG ratio for black on white', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 1);
  });

  it('keeps the committed tokens.css in sync with the generator (run: pnpm --filter @openeduro/design-tokens generate)', () => {
    const committed = readFileSync(new URL('../tokens.css', import.meta.url), 'utf8');

    expect(committed).toBe(tokensCss());
    expect(readFileSync(new URL('../theme.css', import.meta.url), 'utf8')).toBe(themeCss());
  });
});

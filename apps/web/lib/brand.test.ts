import {
  contrastRatio,
  NON_TEXT_PAIRS,
  palettes,
  TEXT_PAIRS,
  type Palette,
} from '@openeduro/design-tokens';
import { describe, expect, it } from 'vitest';
import { brandVariables } from './brand';

/** The design system's palette with the brand's variables in place, as `app/learn/student-area.css` maps them. */
function branded(palette: Palette, variables: Record<string, string>, prefix: string): Palette {
  const value = (name: string) => variables[`--brand-${prefix}${name}`] ?? '';
  return {
    ...palette,
    primary: value('primary'),
    primaryHover: value('primary-hover'),
    primaryActive: value('primary-hover'),
    primaryForeground: value('primary-foreground'),
    ring: value('primary'),
    accent: value('accent'),
    accentForeground: value('accent-foreground'),
  };
}

function failingPairs(palette: Palette): string[] {
  const failing = (pairs: [string, string][], minimum: number) =>
    pairs
      .filter(([a, b]) => contrastRatio(palette[a], palette[b]) < minimum)
      .map(([a, b]) => `${a} on ${b}`);
  return [...failing(TEXT_PAIRS, 4.5), ...failing(NON_TEXT_PAIRS, 3)];
}

// Colours with at least 4.5:1 to white text, the onboarding's rule: the demo's teal, the mockups' orange, a grey just
// above the limit, navy, black and violet.
const BRANDS = ['#0F766E', '#C2410C', '#767676', '#000080', '#000000', '#6D28D9'];

describe('brandVariables (student area)', () => {
  it.each(BRANDS)('keeps every text and control pair of both schemes readable with %s', (brand) => {
    const variables = brandVariables(brand);
    expect(variables).not.toBeNull();
    expect(failingPairs(branded(palettes.light, variables ?? {}, ''))).toEqual([]);
    expect(failingPairs(branded(palettes.dark, variables ?? {}, 'dark-'))).toEqual([]);
  });

  it('uses the colour itself for light buttons when it is readable already', () => {
    expect(brandVariables('#0F766E')).toMatchObject({
      '--brand-primary': '#0F766E',
      '--brand-primary-foreground': '#FFFFFF',
    });
  });

  it('keeps the default tokens without a valid colour', () => {
    expect(brandVariables(null)).toBeNull();
    expect(brandVariables('red')).toBeNull();
    expect(brandVariables('#12345')).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';
import {
  alignVars,
  columnsVars,
  deviceForWidth,
  fontSizeVars,
  isSpacing,
  resolveValue,
  sanitizeResponsive,
  spacingVars,
  withOverride,
  withoutOverride,
  type Responsive,
} from './responsive-values';

// PLAN 1.9, ADR 0019: desktop is the base; tablet and mobile inherit it until they are overridden.

describe('inheritance', () => {
  const size: Responsive<number> = { desktop: 44, tablet: 38 };

  it('lets the tablet inherit the desktop, and the phone inherit the tablet', () => {
    expect(resolveValue({ desktop: 44 }, 'tablet')).toEqual({ value: 44, from: 'desktop' });
    expect(resolveValue(size, 'mobile')).toEqual({ value: 38, from: 'tablet' });
    expect(resolveValue({ desktop: 44 }, 'mobile')).toEqual({ value: 44, from: 'desktop' });
    expect(resolveValue({ ...size, mobile: 30 }, 'mobile')).toEqual({ value: 30, from: 'mobile' });
  });

  it('overrides and restores one device without changing the others or the original', () => {
    const phone = withOverride(size, 'mobile', 30);

    expect(phone).toEqual({ desktop: 44, tablet: 38, mobile: 30 });
    expect(withoutOverride(phone, 'tablet')).toEqual({ desktop: 44, mobile: 30 });
    expect(withOverride(size, 'desktop', 48)).toEqual({ desktop: 48, tablet: 38 });
    expect(size).toEqual({ desktop: 44, tablet: 38 });
  });

  it('keeps the desktop value, which is the base', () => {
    expect(withoutOverride(size, 'desktop')).toEqual(size);
  });
});

describe('deviceForWidth (design system: tablet from 768 px, desktop from 1024 px)', () => {
  it.each([
    ['100%', 'desktop'],
    [1280, 'desktop'],
    [1024, 'desktop'],
    [1023, 'tablet'],
    [768, 'tablet'],
    [767, 'mobile'],
    [390, 'mobile'],
  ] as const)('reads the editor viewport %j as %s', (width, device) => {
    expect(deviceForWidth(width)).toBe(device);
  });
});

describe('sanitizing what a stored page says', () => {
  const isSize = (value: unknown): value is number =>
    typeof value === 'number' && Number.isFinite(value);

  it('drops values that are not valid, so the device inherits instead', () => {
    expect(
      sanitizeResponsive({ desktop: 44, tablet: '38px', mobile: 30, wide: 99 }, isSize, 16),
    ).toEqual({ desktop: 44, mobile: 30 });
  });

  it('ignores an array or a value of another shape', () => {
    expect(sanitizeResponsive([44], isSize, 16)).toEqual({ desktop: 16 });
    expect(isSpacing({ top: 1, right: 1, bottom: 1 })).toBe(false);
    expect(isSpacing(null)).toBe(false);
    expect(isSpacing({ top: 0, right: 400, bottom: 0, left: 0 })).toBe(true);
  });

  it('falls back to the default when the base is missing or not valid', () => {
    expect(sanitizeResponsive({ tablet: 38 }, isSize, 16)).toEqual({ desktop: 16, tablet: 38 });
    expect(sanitizeResponsive('44', isSize, 16)).toEqual({ desktop: 16 });
    expect(sanitizeResponsive(null, isSize, 16)).toEqual({ desktop: 16 });
  });
});

describe('CSS variables: every device resolved, so nested blocks never inherit a parent value', () => {
  it('writes font sizes in px within 8–200', () => {
    expect(fontSizeVars({ desktop: 44, mobile: 30 }, 16)).toEqual({
      '--oe-font-size-d': '44px',
      '--oe-font-size-t': '44px',
      '--oe-font-size-m': '30px',
    });
    expect(fontSizeVars({ desktop: 500, tablet: 4, mobile: 12.5 }, 16)).toEqual({
      '--oe-font-size-d': '16px',
      '--oe-font-size-t': '16px',
      '--oe-font-size-m': '12.5px',
    });
  });

  it('accepts the limits themselves', () => {
    expect(fontSizeVars({ desktop: 8, mobile: 200 }, 16)).toEqual({
      '--oe-font-size-d': '8px',
      '--oe-font-size-t': '8px',
      '--oe-font-size-m': '200px',
    });
  });

  it('accepts only left, center and right for alignment', () => {
    expect(alignVars({ desktop: 'left', mobile: 'center' })).toEqual({
      '--oe-align-d': 'left',
      '--oe-align-t': 'left',
      '--oe-align-m': 'center',
    });
    expect(alignVars({ desktop: 'left; background: url(x)', tablet: 'right' })).toEqual({
      '--oe-align-d': 'left',
      '--oe-align-t': 'right',
      '--oe-align-m': 'right',
    });
  });

  it('writes the four paddings in px within 0–400, dropping a device with a bad side', () => {
    expect(
      spacingVars({
        desktop: { top: 40, right: 40, bottom: 40, left: 40 },
        mobile: { top: 24, right: 20, bottom: 28, left: 20 },
        tablet: { top: 32, right: '32', bottom: 32, left: 32 },
      }),
    ).toEqual({
      '--oe-padding-d': '40px 40px 40px 40px',
      '--oe-padding-t': '40px 40px 40px 40px',
      '--oe-padding-m': '24px 20px 28px 20px',
    });
  });

  it('allows 1 to 4 whole columns', () => {
    expect(columnsVars({ desktop: 3, tablet: 2, mobile: 1 })).toEqual({
      '--oe-columns-d': '3',
      '--oe-columns-t': '2',
      '--oe-columns-m': '1',
    });
    expect(columnsVars({ desktop: 9, mobile: 1.5 })).toEqual({
      '--oe-columns-d': '1',
      '--oe-columns-t': '1',
      '--oe-columns-m': '1',
    });
  });
});

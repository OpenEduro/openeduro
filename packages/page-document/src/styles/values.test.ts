import { describe, expect, it } from 'vitest';
import {
  colorHex,
  colorPickerValue,
  colorSchema,
  formatColor,
  formatLength,
  lengthSchema,
  parseColorInput,
} from './values';

// PLAN 1.10 (B1), ADR 0020: a stored value becomes CSS only through these grammars, never as stored text.

describe('lengths', () => {
  const fontSize = lengthSchema({ px: [8, 200], rem: [0.5, 12.5] });

  it('accepts a number within the bounds of an allowed unit', () => {
    expect(fontSize.safeParse({ value: 44, unit: 'px' }).success).toBe(true);
    expect(fontSize.safeParse({ value: 2.5, unit: 'rem' }).success).toBe(true);
  });

  it.each([
    { value: 4, unit: 'px' },
    { value: 44, unit: 'rem' },
    { value: 44, unit: 'vw' },
    { value: Number.NaN, unit: 'px' },
    { value: '44', unit: 'px' },
    { value: 44, unit: 'px;color:red' },
    '44px',
    null,
  ])('refuses %j', (value) => {
    expect(fontSize.safeParse(value).success).toBe(false);
  });

  it('writes plain numbers, never in exponent notation', () => {
    expect(formatLength({ value: 44, unit: 'px' })).toBe('44px');
    expect(formatLength({ value: 0.1 + 0.2, unit: 'rem' })).toBe('0.3rem');
    expect(formatLength({ value: 50, unit: '%' })).toBe('50%');
  });
});

describe('colours', () => {
  it.each(['#4f46e5', '#4F46E5', '#fff', '#4f46e5cc', { token: 'primary' }])(
    'accepts %j',
    (color) => {
      expect(colorSchema.safeParse(color).success).toBe(true);
    },
  );

  it.each([
    'red',
    '#4f46e',
    '#4f46e5; background: url(x)',
    'var(--primary)',
    { token: 'textMuted' },
    { token: 'primary', extra: 1 },
    42,
  ])('refuses %j', (color) => {
    expect(colorSchema.safeParse(color).success).toBe(false);
  });

  it('writes a hex colour as it is and a token as its theme variable', () => {
    expect(formatColor('#4F46E5')).toBe('#4f46e5');
    expect(formatColor({ token: 'primaryHover' })).toBe('var(--primary-hover)');
  });

  it('gives the #RRGGBB of a colour for the contrast check, unless it is see-through', () => {
    expect(colorHex('#fff')).toBe('#ffffff');
    expect(colorHex({ token: 'primary' })).toBe('#4F46E5');
    expect(colorHex('#4f46e5cc')).toBeUndefined();
  });

  it('gives a theme colour as the dark theme shows it too', () => {
    expect(colorHex({ token: 'surface' }, 'dark')).toBe('#111827');
    expect(colorHex('#ffffff', 'dark')).toBe('#ffffff');
  });

  it.each([
    ['#4F46E5', '#4f46e5'],
    ['  #abc ', '#aabbcc'],
    ['rgb(79, 70, 229)', '#4f46e5'],
    ['rgb(79 70 229 / 50%)', '#4f46e580'],
    ['hsl(0, 0%, 100%)', '#ffffff'],
    ['hsl(240 100% 50%)', '#0000ff'],
  ])('reads the typed colour %j as %s', (text, hex) => {
    expect(parseColorInput(text)).toBe(hex);
  });

  it.each([
    'red',
    'rgb(300, 0, 0)',
    'url(x)',
    '#12',
    '',
    'hsl(1.2.3 50% 50%)',
    'hsl(. 50% 50%)',
    'hsl(10 5.5.5% 50%)',
    `rgb(1${' '.repeat(40_000)}x`,
  ])('does not read %j', (text) => {
    expect(parseColorInput(text)).toBeUndefined();
  });
});

describe('colorPickerValue (the browser’s colour picker takes #rrggbb only)', () => {
  it.each([
    ['#1A73E8', '#1a73e8'],
    ['#abc', '#aabbcc'],
    ['#1a73e880', '#1a73e8'],
  ])('shows %s as %s', (color, shown) => {
    expect(colorPickerValue(color)).toBe(shown);
  });

  it('shows a theme colour as its HEX', () => {
    expect(colorPickerValue({ token: 'primary' })).toBe(colorHex({ token: 'primary' }));
  });

  it('shows black for no colour', () => {
    expect(colorPickerValue(undefined)).toBe('#000000');
  });
});

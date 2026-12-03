import { describe, expect, it } from 'vitest';
import { contrastWithWhite, isNip, normalizeNip } from '../src/rules';

describe('contrastWithWhite (brand colour behind white text, WCAG)', () => {
  it.each([
    ['#FFFFFF', 1],
    ['#000000', 21],
    ['#767676', 4.54],
    ['#777777', 4.48],
    ['#4f46e5', 6.29],
  ])('rates %s as %d:1', (color, ratio) => {
    expect(contrastWithWhite(color)).toBeCloseTo(ratio, 2);
  });
});

describe('NIP (Polish tax id with a check digit)', () => {
  it.each(['1234563218', '123-456-32-18', ' 123 456 32 18 '])('accepts %j', (value) => {
    expect(isNip(value)).toBe(true);
    expect(normalizeNip(value)).toBe('1234563218');
  });

  it.each([
    ['1234563217', 'wrong check digit'],
    ['1000010000', 'a checksum of 10 is never valid'],
    ['123456321', 'nine digits'],
    ['12345632189', 'eleven digits'],
    ['12345632a8', 'a letter'],
    ['0000000000', 'all zeros pass the checksum but are no NIP'],
  ])('refuses %j (%s)', (value) => {
    expect(isNip(value)).toBe(false);
  });
});

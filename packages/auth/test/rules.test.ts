import { describe, expect, it } from 'vitest';
import { isEmailAddress, passwordStrength } from '../src/rules';

describe('passwordStrength (meter of the Register and NewPassword mockups)', () => {
  it.each([
    ['', 0],
    ['abc', 0],
    // Below the minimum length a password is "too short", however varied its characters (review fix).
    ['abc1', 0],
    ['aB1!', 0],
    ['Abcdefgh1!', 4],
    ['abcdefghij', 1],
    ['abcdefghi1', 2],
    ['Abcdefghi1', 3],
    ['Abcdefghi1!', 4],
    // Polish letters are letters, not symbols.
    ['żółwiki123', 2],
    ['Żółwik 2024', 4],
  ])('rates %j as %i', (password, strength) => {
    expect(passwordStrength(password)).toBe(strength);
  });
});

describe('isEmailAddress (the mockups’ format check before sending)', () => {
  it.each(['anna@domena.pl', 'a.b+c@sub.example.com', 'ewa@example.co'])('accepts %j', (value) => {
    expect(isEmailAddress(value)).toBe(true);
  });

  it.each(['', 'anna', 'anna@domena', 'anna@domena.p', '@domena.pl', 'anna @domena.pl', 'a@@b.pl'])(
    'refuses %j',
    (value) => {
      expect(isEmailAddress(value)).toBe(false);
    },
  );
});

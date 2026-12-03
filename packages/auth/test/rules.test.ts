import { describe, expect, it } from 'vitest';
import {
  isEmailAddress,
  passwordStrength,
  platformAddressProblem,
  platformNameProblem,
} from '../src/rules';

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

describe('platform rules (Onboarding mockups, ADR 0014)', () => {
  it.each([
    ['Ak', null],
    ['x'.repeat(60), null],
    ['A', 'PLATFORM_NAME_LENGTH'],
    ['  A  ', 'PLATFORM_NAME_LENGTH'],
    ['x'.repeat(61), 'PLATFORM_NAME_LENGTH'],
  ])('rates the platform name %j as %s', (name, problem) => {
    expect(platformNameProblem(name)).toBe(problem);
  });

  it.each(['akademia-anny', 'abc', 'a1b', 'x'.repeat(32)])('accepts the address %j', (address) => {
    expect(platformAddressProblem(address)).toBeNull();
  });

  it.each(['ab', '-abc', 'abc-', 'Abc', 'ab_c', 'x'.repeat(33), 'ąbc', 'a b'])(
    'refuses the address %j (3–32 lower-case letters, digits and inner hyphens)',
    (address) => {
      expect(platformAddressProblem(address)).toBe('PLATFORM_ADDRESS_FORMAT');
    },
  );

  it.each(['Akademia\u202Eynna', 'Akademia\u0007', 'Aka\u2066demia'])(
    'refuses control and direction-override characters in the name %j',
    (name) => {
      expect(platformNameProblem(name)).toBe('PLATFORM_NAME_CHARACTERS');
    },
  );

  it.each(['admin', 'www', 'api', 'app', 'openeduro'])('keeps %j reserved', (address) => {
    expect(platformAddressProblem(address)).toBe('PLATFORM_ADDRESS_RESERVED');
  });
});

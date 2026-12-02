import { describe, expect, it } from 'vitest';
import { isSafeRedirect } from '../src/index';

const base = new URL('http://localhost:3000');

describe('isSafeRedirect (no open redirect from our emails, ADR 0009)', () => {
  it.each([
    '/',
    '/welcome',
    '/new-password?x=1#top',
    '/%5Cevil.com',
    '/%2f/evil.com',
    'http://localhost:3000/welcome',
    'HTTP://LOCALHOST:3000/x',
  ])('allows %j (stays on our origin)', (target) => {
    expect(isSafeRedirect(target, base)).toBe(true);
  });

  it.each([
    'https://evil.example/steal',
    '//evil.example/steal',
    '/\\evil.example',
    '\\\\evil.example',
    '\\/evil.example',
    ' //evil.example',
    '/\t/evil.com',
    '/\n/evil.com',
    '/\r/evil.com',
    '/\t\\evil.com',
    'javascript:alert(1)',
    'http://localhost:3000@evil.com',
    'http://evil.com#http://localhost:3000',
    '',
  ])('rejects %j', (target) => {
    expect(isSafeRedirect(target, base)).toBe(false);
  });
});

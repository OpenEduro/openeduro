import { describe, expect, it } from 'vitest';
import { normalizePagePath, pagePathProblem, searchKey } from '../src/rules';

describe('page rules (mockups PagesList, Builder; ADR 0027)', () => {
  it.each(['/', '/o-mnie', '/kursy/pewnosc-siebie', '/a/b/c', '/2026-webinar'])(
    'accepts the address %s',
    (path) => {
      expect(pagePathProblem(path)).toBeNull();
    },
  );

  it.each(['', '/O-mnie', '/o mnie', '/pewność', '/a/b/c/d', '/-a', '/a-', '/a--b', '/a//b', 'x'])(
    'refuses the address %s',
    (path) => {
      expect(pagePathProblem(path)).toBe('invalid');
    },
  );

  it('refuses a segment longer than 60 characters', () => {
    expect(pagePathProblem(`/${'a'.repeat(60)}`)).toBeNull();
    expect(pagePathProblem(`/${'a'.repeat(61)}`)).toBe('invalid');
  });

  it.each([
    '/admin',
    '/api/x',
    '/courses/kurs',
    '/learn',
    '/login',
    '/media',
    '/preview',
    '/register',
  ])('keeps %s for the app itself', (path) => {
    expect(pagePathProblem(path)).toBe('reserved');
  });

  it('allows a reserved word below the first segment', () => {
    expect(pagePathProblem('/oferta/admin')).toBeNull();
  });

  it('writes an address with one leading slash and none at the end, as typed otherwise', () => {
    expect(normalizePagePath(' kursy/pewnosc-siebie/ ')).toBe('/kursy/pewnosc-siebie');
    expect(normalizePagePath('/')).toBe('/');
    expect(normalizePagePath('  ')).toBe('');
    expect(normalizePagePath('/O-Mnie')).toBe('/O-Mnie');
  });

  it('compares search text without case or Polish diacritics, ł included', () => {
    expect(searchKey('Łódź — Strona Główna')).toBe('lodz — strona glowna');
  });
});

describe('normalizePagePath on long input', () => {
  it('reads a long run of slashes in linear time, and only the start of a very long address', () => {
    const started = performance.now();
    expect(normalizePagePath(`a${'/'.repeat(200_000)}x`)).toBe('/a');
    expect(normalizePagePath(`/${'/'.repeat(200_000)}`)).toBe('/');
    expect(performance.now() - started).toBeLessThan(200);
  });
});

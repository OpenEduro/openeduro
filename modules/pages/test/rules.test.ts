import { describe, expect, it } from 'vitest';
import {
  PAGE_PATH_SEGMENT_MAX_LENGTH,
  normalizePagePath,
  pagePathFromName,
  pagePathProblem,
  searchKey,
} from '../src/rules';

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
    '/checkout/kurs',
    '/courses/kurs',
    '/learn',
    '/login',
    '/media',
    '/preview',
    '/register',
    '/thank-you',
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

describe('pagePathFromName (the address a new page gets from its name)', () => {
  it.each([
    ['O mnie', '/o-mnie'],
    ['Łódź – Pewność Siebie, część 2!', '/lodz-pewnosc-siebie-czesc-2'],
    ['  --Webinar   2026__edycja--  ', '/webinar-2026-edycja'],
    ['ŻÓŁW & Co.', '/zolw-co'],
    ['Kursy / Pewność siebie', '/kursy-pewnosc-siebie'],
  ])('builds the address of the page named %s', (name, path) => {
    expect(pagePathFromName(name)).toBe(path);
    expect(pagePathProblem(pagePathFromName(name))).toBeNull();
  });

  it('builds no address from a name without letters or digits', () => {
    expect(pagePathFromName('')).toBe('');
    expect(pagePathFromName(' — !? ')).toBe('');
  });

  it('cuts a long name to one segment of the longest length, without a dash at the end', () => {
    const max = PAGE_PATH_SEGMENT_MAX_LENGTH;
    expect(pagePathFromName(`${'a'.repeat(max - 1)} b`)).toBe(`/${'a'.repeat(max - 1)}`);
    expect(pagePathFromName('abc '.repeat(30))).toHaveLength(max);
    expect(pagePathProblem(pagePathFromName('abc '.repeat(30)))).toBeNull();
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

import { describe, expect, it } from 'vitest';
import {
  COURSE_SLUG,
  COURSE_SLUG_MAX_LENGTH,
  completionsFor,
  courseSlug,
  coursePath,
  searchKey,
} from '../src/rules';

describe('course rules (mockups NewCourse, CourseSettings, LessonEditor; ADR 0023)', () => {
  it.each(['pewnosc-siebie', 'kurs1', 'a', '2026-edycja'])('accepts the address %s', (slug) => {
    expect(COURSE_SLUG.test(slug)).toBe(true);
  });

  it.each(['Pewnosc', 'pewność', '-kurs', 'kurs-', 'kurs--2', 'kurs 2', ''])(
    'refuses the address %s',
    (slug) => {
      expect(COURSE_SLUG.test(slug)).toBe(false);
    },
  );

  it('builds the public address of a course in English, whatever the platform language', () => {
    expect(coursePath('pewnosc-siebie')).toBe('/courses/pewnosc-siebie');
  });

  it.each([
    ['Asertywna komunikacja', 'asertywna-komunikacja'],
    ['Łódź – Pewność Siebie, część 2!', 'lodz-pewnosc-siebie-czesc-2'],
    ['  --Kurs   2026__edycja--  ', 'kurs-2026-edycja'],
    ['ŻÓŁW & Co.', 'zolw-co'],
  ])('builds the address of the course named %s', (title, slug) => {
    expect(courseSlug(title)).toBe(slug);
  });

  it('builds no address from a name without letters or digits', () => {
    expect(courseSlug('')).toBe('');
    expect(courseSlug(' — !? ')).toBe('');
  });

  it('cuts a long name to the longest address, without a dash at the end', () => {
    const slug = courseSlug(`${'a'.repeat(COURSE_SLUG_MAX_LENGTH - 1)} b`);
    expect(slug).toBe('a'.repeat(COURSE_SLUG_MAX_LENGTH - 1));
    expect(courseSlug('abc '.repeat(30))).toHaveLength(COURSE_SLUG_MAX_LENGTH - 1);
    expect(COURSE_SLUG.test(courseSlug('abc '.repeat(30)))).toBe(true);
  });

  it('compares search text without case or Polish diacritics, ł included', () => {
    expect(searchKey('Łódź — Pewność Siebie')).toBe('lodz — pewnosc siebie');
    expect(searchKey('ŻÓŁW')).toBe(searchKey('zolw'));
  });

  it('completes a video lesson by watching or by the button, other lessons by the button', () => {
    expect(completionsFor('video')).toEqual(['watch', 'button']);
    expect(completionsFor('text')).toEqual(['button']);
    expect(completionsFor('audio')).toEqual(['button']);
  });
});

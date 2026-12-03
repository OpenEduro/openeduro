import { describe, expect, it } from 'vitest';
import { COURSE_SLUG, completionsFor, coursePath, searchKey } from '../src/rules';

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

import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  FORMATS,
  acceptedFormats,
  dueOn,
  fileRefusal,
  formatOf,
  mediaKindOf,
  passes,
} from '../src/rules';

const MB = 1024 * 1024;

describe('the rules of an assignment (ADR 0056)', () => {
  it('knows the format of a file by its name', () => {
    expect(
      ['Plan.PDF', 'zdjecie.jpeg', 'skrypt.html', 'bez-rozszerzenia', 'a.svg'].map(formatOf),
    ).toEqual(['pdf', 'jpg', null, null, null]);
    for (const format of FORMATS) expect(formatOf(`praca.${format}`)).toBe(format);
  });

  it('shows recordings, sound and pictures in place', () => {
    expect(mediaKindOf('nagranie.webm', 'audio')).toBe('audio');
    expect(mediaKindOf('film.mov', 'file')).toBe('video');
    expect(mediaKindOf('glos.m4a', 'file')).toBe('audio');
    expect(mediaKindOf('rysunek.jpeg', 'file')).toBe('image');
    expect(mediaKindOf('plan.pdf', 'file')).toBeNull();
  });

  it('takes the formats of each form the creator allows', () => {
    expect(acceptedFormats({ forms: ['file'], formats: ['pdf', 'png'] })).toEqual(['pdf', 'png']);
    expect(acceptedFormats({ forms: ['recording'], formats: ['pdf'] })).toEqual([
      'mp4',
      'mov',
      'webm',
      'mp3',
      'm4a',
    ]);
    expect(acceptedFormats({ forms: ['text'], formats: ['pdf'] })).toEqual([]);
  });

  it('says why a file is not taken', () => {
    const only = { ...DEFAULT_SETTINGS, forms: ['file' as const], formats: ['pdf' as const] };
    const check = (name: string, size: number, kind: 'file' | 'video' = 'file') =>
      fileRefusal({ ...only, megabytes: 1 }, { name, size, kind });
    expect(check('plan.pdf', MB)).toBeNull();
    expect(check('plan.pdf', MB + 1)).toBe('too-large');
    expect(check('plan.pdf', 0)).toBe('empty');
    expect(check('plan.docx', 5)).toBe('invalid-type');
    expect(check('film.mp4', 5, 'video')).toBe('invalid-type');
  });

  it('passes from the threshold up', () => {
    expect([5, 6, 7].map((points) => passes(points, 6))).toEqual([false, true, true]);
  });

  it('counts the due date from the later of the opening and the writing', () => {
    const add = (day: string, days: number) => `${day}+${days}`;
    expect(dueOn(null, '2027-01-01', '2026-12-01', add)).toBeNull();
    expect(dueOn(7, '2027-01-05', '2026-12-01', add)).toBe('2027-01-05+7');
    expect(dueOn(7, '2026-11-05', '2026-12-01', add)).toBe('2026-12-01+7');
  });
});

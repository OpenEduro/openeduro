import { describe, expect, it } from 'vitest';
import {
  IMPORT_ROWS_MAX,
  TAGS_MAX,
  decodeCsv,
  mergeTags,
  parseStudentCsv,
  parseTags,
} from '../src/rules';

describe('tags (mockup StudentDetail)', () => {
  it('reads tags separated by commas, lowered and once each, with Polish letters', () => {
    expect(parseTags(' Kursantka, żółty-kot,vip2026,,kursantka ')).toEqual({
      tags: ['kursantka', 'żółty-kot', 'vip2026'],
    });
    expect(parseTags('  ')).toEqual({ tags: [] });
  });

  it('refuses spaces, other characters, long tags and too many of them', () => {
    expect(parseTags('nowy tag')).toEqual({ problem: 'format' });
    expect(parseTags('tag!')).toEqual({ problem: 'format' });
    expect(parseTags('a'.repeat(41))).toEqual({ problem: 'format' });
    const many = Array.from({ length: TAGS_MAX + 1 }, (_, index) => `t${index}`);
    expect(parseTags(many.join(','))).toEqual({ problem: 'too-many' });
    expect(parseTags(many.slice(1).join(','))).toEqual({ tags: many.slice(1) });
  });

  it('adds tags to those already there, or null past the limit', () => {
    expect(mergeTags(['a', 'b'], ['b', 'c'])).toEqual(['a', 'b', 'c']);
    const full = Array.from({ length: TAGS_MAX }, (_, index) => `t${index}`);
    expect(mergeTags(full, ['t1'])).toEqual(full);
    expect(mergeTags(full, ['nowy'])).toBeNull();
  });
});

describe('the import file (ADR 0038)', () => {
  it('reads commas or semicolons, quotes, Polish or English headers and ignores other columns', () => {
    const comma = 'email,name,tags\r\nanna@example.com,"Nowak, Anna","a, b"\r\n';
    const semicolon =
      '\uFEFFImię i nazwisko;Miasto;E-mail;Tagi\nŁucja Żak;Łódź;LUCJA@example.com;a,b\n';

    expect(parseStudentCsv(comma)).toEqual({
      rows: [{ line: 2, email: 'anna@example.com', name: 'Nowak, Anna', tags: ['a', 'b'] }],
      problems: [],
    });
    expect(parseStudentCsv(semicolon)).toEqual({
      rows: [{ line: 2, email: 'lucja@example.com', name: 'Łucja Żak', tags: ['a', 'b'] }],
      problems: [],
    });
  });

  it('reads a file with emails only, doubled quotes and line breaks inside a cell', () => {
    expect(parseStudentCsv('email\na@example.com')).toEqual({
      rows: [{ line: 2, email: 'a@example.com', name: null, tags: [] }],
      problems: [],
    });
    const parsed = parseStudentCsv(
      'email,name\na@example.com,"Ola ""Ola""\nLis"\n\nb@example.com,Jan',
    );
    expect(parsed).toEqual({
      rows: [
        { line: 2, email: 'a@example.com', name: 'Ola "Ola" Lis', tags: [] },
        { line: 5, email: 'b@example.com', name: 'Jan', tags: [] },
      ],
      problems: [],
    });
  });

  it('names each wrong row by its line and keeps the others', () => {
    const text = [
      'email,name,tags',
      'nie-email,Jan,',
      'a@example.com,Ola,',
      'A@example.com,Ola,',
      'b@example.com,X,',
      'c@example.com,Ewa,zły tag',
      ',Bez adresu,',
    ].join('\n');

    const parsed = parseStudentCsv(text);

    expect(parsed).toMatchObject({ rows: [{ line: 3 }] });
    expect('problems' in parsed && parsed.problems).toEqual([
      { line: 2, email: 'nie-email', reason: 'email' },
      { line: 4, email: 'A@example.com', reason: 'duplicate' },
      { line: 5, email: 'b@example.com', reason: 'name' },
      { line: 6, email: 'c@example.com', reason: 'tags' },
      { line: 7, email: '', reason: 'email' },
    ]);
  });

  it('refuses a file without rows, without an email column, too long, or not text', () => {
    const rows = (count: number) =>
      `email\n${Array.from({ length: count }, (_, index) => `s${index}@example.com`).join('\n')}`;
    expect(parseStudentCsv('')).toEqual({ error: 'empty' });
    expect(parseStudentCsv('email,name\n\n')).toEqual({ error: 'empty' });
    expect(parseStudentCsv('imię,telefon\nAnna,123')).toEqual({ error: 'no-email-column' });
    expect(parseStudentCsv(rows(IMPORT_ROWS_MAX + 1))).toEqual({ error: 'too-many-rows' });
    expect(parseStudentCsv(rows(IMPORT_ROWS_MAX))).toMatchObject({ problems: [] });
    // A quote never closed would swallow every row after it.
    expect(parseStudentCsv('email,uwagi\na@example.com,"źle\nb@example.com,x\n')).toEqual({
      error: 'broken-quote',
    });
    expect(parseStudentCsv('email\u0000\na@example.com')).toEqual({ error: 'not-text' });
  });

  it('takes off the apostrophe our own exports put before a formula', () => {
    expect(parseStudentCsv("email,tags\n'+a@example.com,'-vip\n")).toMatchObject({
      rows: [{ email: '+a@example.com', tags: ['-vip'] }],
    });
  });

  it('decodes UTF-8, and Windows-1250 as Polish Excel saves it', () => {
    expect(decodeCsv(new TextEncoder().encode('Łucja Żak'))).toBe('Łucja Żak');
    expect(decodeCsv(new Uint8Array([0xa3, 0x75, 0x63, 0x6a, 0x61, 0x20, 0xaf, 0x61, 0x6b]))).toBe(
      'Łucja Żak',
    );
  });
});

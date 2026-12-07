import { describe, expect, it } from 'vitest';
import { FILE_RULES, cleanFileName, fileTypeFor, multipartPartSize } from '../src/rules';

const MB = 1024 * 1024;

describe('file rules (mockups LessonEditor, Onboarding brand step; ADR 0025)', () => {
  it("knows each purpose's formats and limits from the mockups", () => {
    expect(Object.keys(FILE_RULES.attachment.types)).toEqual([
      'pdf',
      'docx',
      'xlsx',
      'pptx',
      'zip',
      'mp3',
    ]);
    expect(FILE_RULES.attachment.maxBytes).toBe(100 * MB);
    expect(Object.keys(FILE_RULES.logo.types)).toEqual(['png', 'svg']);
    expect(FILE_RULES.logo.maxBytes).toBe(2 * MB);
    expect(Object.keys(FILE_RULES.audio.types)).toEqual(['mp3']);
    expect(Object.keys(FILE_RULES.video.types)).toEqual(['mp4', 'webm']);
    expect(FILE_RULES.video.maxBytes).toBe(20 * 1024 * MB);
    expect(FILE_RULES.video.multipart).toBe(true);
    expect(FILE_RULES.attachment.multipart).toBe(false);
    // A page's image (PLAN 4): formats every browser shows, never SVG on a public page.
    expect(Object.keys(FILE_RULES.image.types)).toEqual(['jpg', 'jpeg', 'png', 'webp']);
    expect(FILE_RULES.image.maxBytes).toBe(10 * MB);
    expect(FILE_RULES.image.multipart).toBe(false);
    // A lesson's image (PLAN 2.3c): the same formats and limits, but its own purpose, so it is never public.
    expect(FILE_RULES['lesson-image']).toEqual(FILE_RULES.image);
    expect(fileTypeFor('lesson-image', 'schemat.webp')?.contentType).toBe('image/webp');
    expect(fileTypeFor('lesson-image', 'schemat.svg')).toBeNull();
  });

  it("knows a downloadable product's formats: PDF, EPUB, ZIP and MP3, up to 2 GB, sent in parts (PLAN 3)", () => {
    expect(FILE_RULES.product.types).toEqual({
      pdf: 'application/pdf',
      epub: 'application/epub+zip',
      zip: 'application/zip',
      mp3: 'audio/mpeg',
    });
    expect(FILE_RULES.product.maxBytes).toBe(2 * 1024 * MB);
    expect(FILE_RULES.product.multipart).toBe(true);
    expect(fileTypeFor('product', 'Poradnik.EPUB')).toEqual({
      extension: 'epub',
      contentType: 'application/epub+zip',
    });
    expect(fileTypeFor('product', 'nagranie.mp3')?.contentType).toBe('audio/mpeg');
    expect(fileTypeFor('product', 'karta.docx')).toBeNull();
    expect(fileTypeFor('product', 'lekcja.mp4')).toBeNull();
    expect(fileTypeFor('product', 'poradnik.epub.exe')).toBeNull();
  });

  it('takes the type from the extension, whatever its case, never from the browser', () => {
    expect(fileTypeFor('attachment', 'Karta pracy.PDF')).toEqual({
      extension: 'pdf',
      contentType: 'application/pdf',
    });
    expect(fileTypeFor('logo', 'logo.svg')?.contentType).toBe('image/svg+xml');
    expect(fileTypeFor('video', 'lekcja.mp4')?.contentType).toBe('video/mp4');
    expect(fileTypeFor('attachment', 'prezentacja.key')).toBeNull();
    expect(fileTypeFor('attachment', 'bez-rozszerzenia')).toBeNull();
    expect(fileTypeFor('logo', 'logo.jpg')).toBeNull();
    expect(fileTypeFor('audio', 'nagranie.mp3.exe')).toBeNull();
  });

  it('keeps only the last part of a path, drops control characters and shortens long names but keeps the extension', () => {
    expect(cleanFileName('C:\\Users\\anna\\karta.pdf')).toBe('karta.pdf');
    expect(cleanFileName('/home/anna/../karta.pdf')).toBe('karta.pdf');
    expect(cleanFileName('  kar\u0000ta\n.pdf  ')).toBe('karta.pdf');
    const long = cleanFileName(`${'a'.repeat(300)}.pdf`);
    expect(long).toHaveLength(200);
    expect(long.endsWith('.pdf')).toBe(true);
    expect(cleanFileName('   ')).toBe('');
  });

  it('drops direction overrides and never cuts a character in half', () => {
    expect(cleanFileName('faktura\u202Efdp.exe')).toBe('fakturafdp.exe');
    expect(cleanFileName('a\u200Fb\u2066c.pdf')).toBe('abc.pdf');
    const emoji = cleanFileName(`${'😀'.repeat(150)}.pdf`);
    expect(emoji.endsWith('.pdf')).toBe(true);
    expect(emoji).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
  });

  it('gives every multipart upload a fixed part size: at least 8 MiB, at most 10 000 parts', () => {
    const MiB = 1024 * 1024;
    expect(multipartPartSize(1)).toBe(8 * MiB);
    expect(multipartPartSize(80 * MiB)).toBe(8 * MiB);
    const large = 200 * 1024 * MiB;
    expect(multipartPartSize(large) % MiB).toBe(0);
    expect(Math.ceil(large / multipartPartSize(large))).toBeLessThanOrEqual(10_000);
  });
});

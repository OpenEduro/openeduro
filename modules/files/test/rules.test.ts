import { describe, expect, it } from 'vitest';
import { FILE_RULES, cleanFileName, fileTypeFor } from '../src/rules';

const MB = 1024 * 1024;

describe('file rules (mockups LessonEditor, Onboarding brand step; ADR 0024)', () => {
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
});

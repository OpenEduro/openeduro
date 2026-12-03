import { describe, expect, it } from 'vitest';
import { headingLevel, pageMetadata, plainText, safeHref } from './page-content';

// PLAN 1.9, ADR 0019: what a stored page says is checked before it reaches the HTML (links, headings, metadata).

describe('safeHref', () => {
  it.each([
    ['https://example.com/kurs', 'https://example.com/kurs'],
    ['http://example.com', 'http://example.com/'],
    ['/kursy/pewnosc-siebie', '/kursy/pewnosc-siebie'],
    ['#zapisy', '#zapisy'],
    ['mailto:anna@example.com', 'mailto:anna@example.com'],
  ])('keeps %j', (href, safe) => {
    expect(safeHref(href)).toBe(safe);
  });

  it.each([
    'javascript:alert(1)',
    ' JaVaScRiPt:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    '//evil.example/path',
    '/\\evil.example/path',
    // Browsers drop tabs and line breaks inside a URL, so these become //evil.example.
    '/\t/evil.example',
    '/\n/evil.example',
    '\t//evil.example',
    '/\r\\evil.example',
    'vbscript:msgbox(1)',
    '',
    42,
    undefined,
  ])('refuses %j', (href) => {
    expect(safeHref(href)).toBeUndefined();
  });
});

describe('plainText', () => {
  it('keeps text and turns anything else into nothing', () => {
    expect(plainText('Dołącz za 497 zł')).toBe('Dołącz za 497 zł');
    expect(plainText({ __html: '<script>' })).toBe('');
    expect(plainText(42)).toBe('');
  });
});

describe('headingLevel (SEO: the level is semantic, the size per device is visual)', () => {
  it.each(['h1', 'h2', 'h3'] as const)('keeps %s', (level) => {
    expect(headingLevel(level)).toBe(level);
  });

  it.each(['h4', 'div', 'script', undefined])('falls back to h2 for %j', (level) => {
    expect(headingLevel(level)).toBe('h2');
  });
});

describe('pageMetadata (the page title and description from the stored root)', () => {
  it('reads a trimmed title and description', () => {
    expect(
      pageMetadata({ title: '  Pewność siebie w pracy ', description: 'Kurs online, 9 lekcji.' }),
    ).toEqual({ title: 'Pewność siebie w pracy', description: 'Kurs online, 9 lekcji.' });
  });

  it('leaves out what is empty or not text, and shortens what is too long', () => {
    expect(pageMetadata({ title: '   ', description: 7 })).toEqual({});
    expect(pageMetadata(null)).toEqual({});
    const long = pageMetadata({ title: 'T'.repeat(200), description: 'D'.repeat(400) });
    expect(long.title).toHaveLength(70);
    expect(long.description).toHaveLength(160);
  });
});

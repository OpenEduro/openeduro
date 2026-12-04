import { describe, expect, it } from 'vitest';
import {
  containerLabel,
  containerTag,
  definitionItems,
  headingLevel,
  linkAttributes,
  pageMetadata,
  plainText,
  safeHref,
  tableData,
} from './page-content';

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
  it.each(['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] as const)('keeps %s', (level) => {
    expect(headingLevel(level)).toBe(level);
  });

  it.each(['h7', 'div', 'script', undefined])('falls back to h2 for %j', (level) => {
    expect(headingLevel(level)).toBe('h2');
  });
});

describe('containerTag', () => {
  it.each(['section', 'article', 'aside', 'nav', 'header', 'footer', 'div'] as const)(
    'keeps %s',
    (tag) => {
      expect(containerTag(tag)).toBe(tag);
    },
  );

  it.each(['main', 'body', 'script', 'iframe', 'constructor', 7])(
    'falls back to div for %j',
    (tag) => {
      expect(containerTag(tag)).toBe('div');
    },
  );
});

describe('containerLabel (a name for screen readers only where it names a landmark)', () => {
  it.each(['section', 'article', 'aside', 'nav'] as const)('names a %s', (tag) => {
    expect(containerLabel(tag, '  Stopka ')).toBe('Stopka');
  });

  it.each(['header', 'footer', 'div', 'main', 7])('gives no name to %j', (tag) => {
    expect(containerLabel(tag, 'Stopka')).toBeUndefined();
  });

  it('gives no name for an empty or non-text label', () => {
    expect(containerLabel('nav', '   ')).toBeUndefined();
    expect(containerLabel('nav', { a: 1 })).toBeUndefined();
  });
});

describe('linkAttributes', () => {
  it('adds noopener and noreferrer to a link that opens a new tab, with the allowed rel values', () => {
    expect(linkAttributes({ href: '/kurs', newTab: true, rel: ['sponsored', 'nofollow'] })).toEqual(
      {
        href: '/kurs',
        target: '_blank',
        rel: 'nofollow sponsored noopener noreferrer',
      },
    );
  });

  it('keeps only known rel values, and nothing for an unsafe address', () => {
    expect(linkAttributes({ href: '/kurs', newTab: false, rel: ['ugc', 'opener', 'x y'] })).toEqual(
      {
        href: '/kurs',
        rel: 'ugc',
      },
    );
    expect(linkAttributes({ href: '/kurs', newTab: 'yes', rel: 'nofollow' })).toEqual({
      href: '/kurs',
    });
    expect(linkAttributes({ href: 'javascript:alert(1)', newTab: true, rel: [] })).toEqual({});
  });
});

describe('tableData', () => {
  it('reads the caption, the header options and the cells as text', () => {
    expect(
      tableData({
        caption: ' Plan zajęć ',
        headerRow: true,
        headerColumn: 'yes',
        rows: [
          { cells: [{ text: 'Dzień' }, { text: 'Temat' }] },
          { cells: [{ text: 'Pon' }, { text: { x: 1 } }, { text: 'nadmiar' }] },
        ],
      }),
    ).toEqual({
      caption: 'Plan zajęć',
      headerRow: true,
      headerColumn: false,
      rows: [
        ['Dzień', 'Temat', ''],
        ['Pon', '', 'nadmiar'],
      ],
    });
  });

  it('keeps at most 200 rows of 20 cells, of at most 500 characters', () => {
    const cells = Array.from({ length: 30 }, () => ({ text: 'x'.repeat(600) }));
    const { rows } = tableData({ rows: Array.from({ length: 300 }, () => ({ cells })) });
    expect(rows).toHaveLength(200);
    expect(rows[0]).toHaveLength(20);
    expect(rows[0]?.[0]).toHaveLength(500);
  });

  it('reads anything else as an empty table', () => {
    expect(tableData(null)).toEqual({
      caption: '',
      headerRow: false,
      headerColumn: false,
      rows: [],
    });
  });
});

describe('definitionItems', () => {
  it('keeps terms with their descriptions as text, at most 100', () => {
    expect(
      definitionItems([
        { term: 'Czas', description: '6 tygodni' },
        { term: 'Bez opisu' },
        'x',
        { term: { a: 1 }, description: 'tylko opis' },
      ]),
    ).toEqual([
      { term: 'Czas', description: '6 tygodni' },
      { term: 'Bez opisu', description: '' },
      { term: '', description: 'tylko opis' },
    ]);
    expect(definitionItems(Array.from({ length: 150 }, () => ({ term: 't' })))).toHaveLength(100);
    expect(definitionItems(null)).toEqual([]);
  });

  it('cuts a huge text without reading all of it', () => {
    const [item] = definitionItems([{ term: '😀'.repeat(5_000_000), description: 'a' }]);
    expect(Array.from(item?.term ?? '')).toHaveLength(500);
    expect(item?.term.startsWith('😀')).toBe(true);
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

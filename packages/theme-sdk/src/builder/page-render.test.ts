import { LESSON_BLOCK_TYPES } from '@openeduro/page-document/lesson';
import { Render } from '@puckeditor/core/rsc';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { editorSafeData, renderConfig, type BuilderData } from './blocks';

// ADR 0022: the public page renders rich text only through @openeduro/page-document/rich-text. Puck renders a field declared as
// `richtext` in the render config itself, as HTML, so the render config must never declare one. The editor sets the
// stored HTML as HTML before its in-place editor loads, so it gets a cleaned copy of the page.

const ATTACK = '<p>a<img src="x" onerror="alert(1)"><script>alert(2)</script></p>';

const page = (content: unknown[]) => ({ root: { props: {} }, content }) as unknown as BuilderData;
const textBlock = (id: string, text: string) => ({ type: 'Text', props: { id, text, styles: {} } });
const quoteBlock = (id: string, quote: string) => ({
  type: 'Quote',
  props: { id, quote, source: '', styles: {} },
});

describe('the page builder render config', () => {
  it('declares no rich text field', () => {
    const fields = Object.values(renderConfig().components).flatMap((component) =>
      Object.values(component.fields ?? {}),
    );
    expect(fields.map((field) => field.type)).not.toContain('richtext');
  });

  it('renders stored rich text through the allowlist', () => {
    const html = renderToStaticMarkup(
      createElement(Render, {
        config: renderConfig(),
        data: page([textBlock('Text-1', ATTACK), quoteBlock('Quote-1', ATTACK)]),
      }),
    );
    expect(html).toContain('<div class="oe-text" data-oe-id="Text-1"><p>a</p></div>');
    expect(html).toContain('<blockquote><p>a</p></blockquote>');
    expect(html).not.toMatch(/<img|<script|onerror/);
  });
});

const render = (content: unknown[]) =>
  renderToStaticMarkup(createElement(Render, { config: renderConfig(), data: page(content) }));

describe('the blocks on the public page', () => {
  it('names a landmark container for screen readers, and never a header, footer or div', () => {
    const container = (id: string, tag: string) => ({
      type: 'Container',
      props: { id, tag, label: 'Nazwa', styles: {}, items: [] },
    });
    const html = render([
      container('Container-1', 'nav'),
      container('Container-2', 'div'),
      container('Container-3', 'footer'),
    ]);
    expect(html).toContain(
      '<nav data-oe-id="Container-1" aria-label="Nazwa" class="oe-container">',
    );
    expect(html).toContain('<div data-oe-id="Container-2" class="oe-container">');
    expect(html).toContain('<footer data-oe-id="Container-3" class="oe-container">');
  });

  it('hides a decorative icon from screen readers and names a described one', () => {
    const icon = (id: string, label: string) => ({
      type: 'Icon',
      props: { id, icon: 'star', label, styles: {} },
    });
    const html = render([icon('Icon-1', ''), icon('Icon-2', 'Ocena')]);
    expect(html).toMatch(/data-oe-id="Icon-1"><svg[^>]*aria-hidden="true"/);
    expect(html).toMatch(/data-oe-id="Icon-2"><svg[^>]*role="img"[^>]*aria-label="Ocena"/);
  });

  it('shows a quote’s source only when it is given', () => {
    const quote = (id: string, source: unknown) => ({
      type: 'Quote',
      props: { id, quote: '<p>q</p>', source, styles: {} },
    });
    const html = render([
      quote('Quote-1', 'Marta'),
      quote('Quote-2', '  '),
      quote('Quote-3', { a: 1 }),
    ]);
    expect(html.match(/<figcaption>/g)).toHaveLength(1);
    expect(html).toContain('<figcaption>Marta</figcaption>');
  });

  it('puts a table in a box scrolled by keyboard and named by the caption', () => {
    const table = (id: string, caption: string) => ({
      type: 'Table',
      props: {
        id,
        caption,
        headerRow: true,
        headerColumn: false,
        rows: [{ cells: [{ text: 'a' }] }],
        styles: {},
      },
    });
    const html = render([table('Table-1', 'Program'), table('Table-2', '')]);
    expect(html).toContain(
      '<div class="oe-table-scroll" tabindex="0" role="region" aria-labelledby="Table-1-caption"><table class="oe-table" data-oe-id="Table-1"><caption id="Table-1-caption">Program</caption>',
    );
    expect(html).toContain(
      '<div class="oe-table-scroll" tabindex="0"><table class="oe-table" data-oe-id="Table-2"><thead>',
    );
  });
});

describe('a table and a definition list edited in place', () => {
  const editor = (text: string) => createElement('span', { 'data-editor': '' }, text);

  it('marks every row with its position in the data, header row included, for its height', () => {
    const html = render([
      {
        type: 'Table',
        props: {
          id: 'Table-1',
          caption: '',
          headerRow: true,
          headerColumn: false,
          rows: [
            { cells: [{ text: 'h' }] },
            { cells: [{ text: 'a' }] },
            { cells: [{ text: 'b' }] },
          ],
          styles: {},
        },
      },
    ]);
    expect(html).toContain('<thead><tr data-oe-row="0"><th scope="col">h</th></tr></thead>');
    expect(html).toContain(
      '<tr data-oe-row="1"><td>a</td></tr><tr data-oe-row="2"><td>b</td></tr>',
    );
  });

  it('shows the editor’s in-place fields for the cells and the caption, an empty caption too', () => {
    const html = render([
      {
        type: 'Table',
        props: {
          id: 'Table-1',
          caption: editor(''),
          headerRow: false,
          headerColumn: false,
          rows: [{ cells: [{ text: editor('a') }, { text: 'b' }] }],
          styles: {},
        },
      },
      {
        type: 'DefinitionList',
        props: {
          id: 'DefinitionList-1',
          items: [{ term: editor('t'), description: editor('d') }],
          styles: {},
        },
      },
    ]);
    expect(html).toContain('<caption id="Table-1-caption"><span data-editor=""></span></caption>');
    expect(html).toContain('<td><span data-editor="">a</span></td><td>b</td>');
    expect(html).toContain(
      '<dt><span data-editor="">t</span></dt><dd><span data-editor="">d</span></dd>',
    );
  });
});

describe('editorSafeData (the page as the editor gets it)', () => {
  it('cleans the rich text of every Text and Quote, nested ones too', () => {
    const data = page([
      {
        type: 'Container',
        props: {
          id: 'Container-1',
          tag: 'section',
          label: '',
          styles: {},
          items: [textBlock('Text-1', ATTACK)],
        },
      },
      quoteBlock('Quote-1', ATTACK),
    ]);
    const json = JSON.stringify(editorSafeData(data));
    expect(json).not.toMatch(/<img|<script|onerror/);
    expect(json.match(/<p>a<\/p>/g)).toHaveLength(2);
  });

  it('leaves the other props as they are', () => {
    const heading = {
      type: 'Heading',
      props: { id: 'Heading-1', text: '<b>x</b>', level: 'h1', styles: {} },
    };
    expect(editorSafeData(page([heading])).content).toEqual([heading]);
  });
});

describe('classes on the rendered page (B4, ADR 0026)', () => {
  it('adds a block’s valid classes to its element, and nothing else', () => {
    const html = renderToStaticMarkup(
      createElement(Render, {
        config: renderConfig(),
        data: page([
          {
            type: 'Heading',
            props: {
              id: 'Heading-1',
              text: 'Tytuł',
              level: 'h2',
              styles: {},
              classes: ['brand', 'x" onclick="alert(1)', 'muted'],
            },
          },
          {
            type: 'Button',
            props: {
              id: 'Button-1',
              label: 'Kup',
              href: '/kup',
              newTab: false,
              rel: [],
              styles: {},
              classes: ['cta'],
            },
          },
        ]),
      }),
    );
    expect(html).toContain(
      'class="oe-heading oe-class-brand oe-class-muted" data-oe-id="Heading-1"',
    );
    expect(html).toContain('class="oe-button oe-class-cta"');
    expect(html).not.toContain('onclick');
  });
});

// PLAN 2.3c, ADR 0031: a lesson's content is rendered by the same blocks inside the student area, which already has
// its own `<main>` and the lesson's title as the h1. The page variant stays as it is.
describe('the page and lesson variants of the render config', () => {
  const FILE = '0b6a3c1e-2f4d-4e5a-9b7c-1d2e3f4a5b6c';
  const PLATFORM = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
  const LESSON = '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
  const image = {
    type: 'Image',
    props: {
      id: 'Image-1',
      image: { fileId: FILE, width: 640, height: 360 },
      alt: 'Autorka',
      decorative: false,
      styles: {},
    },
  };
  const renderAs = (
    variant: 'page' | 'lesson' | undefined,
    content: unknown[],
    mediaBase?: string,
  ) =>
    renderToStaticMarkup(
      createElement(Render, {
        config: variant ? renderConfig(variant) : renderConfig(),
        data: page(content),
        ...(mediaBase ? { metadata: { mediaBase } } : {}),
      }),
    );

  it('renders a page as the document’s main landmark, by default and as the page variant', () => {
    expect(renderAs(undefined, [])).toBe('<main class="oe-page"></main>');
    expect(renderAs('page', [])).toBe('<main class="oe-page"></main>');
  });

  it('renders a lesson’s content in a plain container, never a second main', () => {
    const html = renderAs('lesson', [textBlock('Text-1', '<p>a</p>')]);
    expect(html).toBe(
      '<div class="oe-page"><div class="oe-text" data-oe-id="Text-1"><p>a</p></div></div>',
    );
  });

  it('shows a page’s images from /media and a lesson’s from /learn/media, each only from its own', () => {
    expect(renderAs('page', [image], `/media/${PLATFORM}`)).toContain(
      `src="/media/${PLATFORM}/${FILE}"`,
    );
    expect(renderAs('lesson', [image], `/learn/media/${LESSON}`)).toContain(
      `src="/learn/media/${LESSON}/${FILE}"`,
    );
    expect(renderAs('page', [image], `/learn/media/${LESSON}`)).not.toContain('<img');
    expect(renderAs('lesson', [image], `/media/${PLATFORM}`)).not.toContain('<img');
  });

  it('keeps a page’s h1, and renders a lesson’s stored h1 as an h2 under the lesson’s title', () => {
    const heading = {
      type: 'Heading',
      props: { id: 'Heading-1', text: 'Tytuł', level: 'h1', styles: {} },
    };
    expect(renderAs('page', [heading])).toContain('<h1 class="oe-heading"');
    expect(renderAs('lesson', [heading])).toContain('<h2 class="oe-heading"');
    expect(renderAs('lesson', [heading])).not.toContain('<h1');
  });

  it('offers a lesson only the blocks lessons allow, and a page every block', () => {
    expect(Object.keys(renderConfig('lesson').components).sort()).toEqual(
      [...LESSON_BLOCK_TYPES].sort(),
    );
    expect(Object.keys(renderConfig('page').components)).toEqual(
      Object.keys(renderConfig().components),
    );
  });
});

import { describe, expect, it } from 'vitest';
import {
  DOCUMENT_LIMITS,
  documentImages,
  offeredItems,
  validateDocument,
  withImageSizes,
  type DocumentCheck,
} from './document';

const FILE = '0b8f6f1e-5c1a-4c39-9a52-3f1d2c7a9e10';
const OTHER_FILE = '5d2c8a41-7e93-4b6f-8c10-2a9f4e6b1d37';

const heading = (id: string, extra: Record<string, unknown> = {}) => ({
  type: 'Heading',
  props: { id, text: 'Tytuł', level: 'h1', styles: {}, ...extra },
});
const container = (id: string, items: unknown[] = []) => ({
  type: 'Container',
  props: { id, tag: 'section', label: '', styles: {}, items },
});
const page = (content: unknown[], root: Record<string, unknown> = {}) => ({
  root: { props: { title: 'Strona', description: '', ...root } },
  content,
});

const problemsOf = (check: DocumentCheck) => (check.ok ? [] : check.problems);
const documentOf = (check: DocumentCheck) => {
  if (!check.ok) throw new Error(JSON.stringify(check.problems));
  return check.document;
};

/** A chain of containers, `depth` blocks deep. */
const nested = (depth: number): unknown =>
  depth === 1 ? container('Container-1') : container(`Container-${depth}`, [nested(depth - 1)]);

describe('validateDocument', () => {
  it('accepts a page of every block the builder has', () => {
    const data = page([
      container('Container-hero', [
        heading('Heading-hero'),
        { type: 'Text', props: { id: 'Text-1', text: '<p>Hej</p>', styles: {} } },
        {
          type: 'Quote',
          props: { id: 'Quote-1', quote: '<p>Cytat</p>', source: 'Ania', styles: {} },
        },
        {
          type: 'DefinitionList',
          props: { id: 'DefinitionList-1', items: [{ term: 'A', description: 'B' }], styles: {} },
        },
        { type: 'Divider', props: { id: 'Divider-1', styles: {} } },
        {
          type: 'Table',
          props: {
            id: 'Table-1',
            caption: 'Ceny',
            headerRow: true,
            headerColumn: false,
            rows: [{ cells: [{ text: 'a' }, { text: 'b' }] }],
            styles: {},
          },
        },
        {
          type: 'Details',
          props: { id: 'Details-1', summary: 'Pytanie', open: false, styles: {}, items: [] },
        },
        { type: 'Icon', props: { id: 'Icon-1', icon: 'star', label: '', styles: {} } },
        {
          type: 'Button',
          props: {
            id: 'Button-1',
            label: 'Kup',
            href: 'https://example.com',
            newTab: true,
            rel: ['nofollow'],
            styles: {},
            classes: ['abc123'],
            css: { desktop: 'color: red', mobile: '& { color: blue }' },
          },
        },
        {
          type: 'Image',
          props: {
            id: 'Image-1',
            image: { fileId: FILE, width: 1200, height: 800 },
            alt: 'Autorka kursu',
            decorative: false,
            styles: {},
          },
        },
      ]),
    ]);
    expect(problemsOf(validateDocument(data))).toEqual([]);
  });

  it('keeps the root’s settings: title, description, classes, CSS, the sharing image and noindex', () => {
    const root = {
      title: 'Kurs',
      description: 'Opis',
      classes: [{ id: 'abc123', name: 'Akcent', styles: { desktop: { normal: {} } } }],
      css: 'body { color: red }',
      ogImage: { fileId: FILE, width: 1200, height: 630 },
      noindex: true,
    };
    expect(documentOf(validateDocument(page([], root))).root.props).toEqual(root);
  });

  it('refuses what is not a page', () => {
    for (const raw of [null, 'x', [], { content: 'x' }, { root: 'x', content: [] }]) {
      expect(problemsOf(validateDocument(raw))).toEqual([{ path: '', reason: 'not-a-page' }]);
    }
  });

  it('refuses Puck’s legacy zones: the builder keeps nested blocks in slots', () => {
    expect(problemsOf(validateDocument({ ...page([]), zones: { 'a:b': [] } }))).toEqual([
      { path: 'zones', reason: 'not-a-page' },
    ]);
    expect(validateDocument({ ...page([]), zones: {} }).ok).toBe(true);
  });

  it('starts an empty root and leaves out keys it does not know', () => {
    expect(documentOf(validateDocument({ content: [], extra: 1 }))).toEqual({
      root: { props: {} },
      content: [],
    });
  });

  it('refuses unknown block types, also names found on every object', () => {
    for (const type of ['Script', 'constructor', '__proto__', 'toString', 'hasOwnProperty']) {
      expect(problemsOf(validateDocument(page([{ type, props: { id: 'X-1' } }])))).toEqual([
        { path: 'content.0', reason: 'unknown-block' },
      ]);
    }
  });

  it('refuses a block without props', () => {
    expect(problemsOf(validateDocument(page([{ type: 'Divider' }])))).toEqual([
      { path: 'content.0', reason: 'invalid-props' },
    ]);
  });

  it('refuses a slot that is not a list, and starts a missing one empty', () => {
    expect(
      problemsOf(validateDocument(page([{ type: 'Container', props: { id: 'C-1', items: 'x' } }]))),
    ).toEqual([{ path: 'content.0.props.items', reason: 'invalid-props' }]);
    const check = validateDocument(page([{ type: 'Details', props: { id: 'D-1', summary: 'a' } }]));
    expect(documentOf(check).content[0]?.props.items).toEqual([]);
  });

  it('refuses ids that could leave a selector, and ids used twice', () => {
    for (const id of ['', 'a"]{}', 'a b', 'x'.repeat(65), 7]) {
      expect(problemsOf(validateDocument(page([heading(id as string)])))).toEqual([
        { path: 'content.0.props.id', reason: 'invalid-id' },
      ]);
    }
    expect(
      problemsOf(validateDocument(page([heading('H-1'), container('C-1', [heading('H-1')])]))),
    ).toEqual([{ path: 'content.1.props.items.0.props.id', reason: 'repeated-id' }]);
  });

  it('refuses values of the wrong kind', () => {
    const cases: [Record<string, unknown>, string][] = [
      [heading('H-1', { level: 'h7' }), 'content.0.props.level'],
      [heading('H-1', { text: { html: 'x' } }), 'content.0.props.text'],
      [heading('H-1', { styles: { phone: {} } }), 'content.0.props.styles'],
      [
        heading('H-1', { styles: { desktop: { normal: { __proto__x: 1 } } } }),
        'content.0.props.styles',
      ],
      [heading('H-1', { classes: ['Not-An-Id'] }), 'content.0.props.classes.0'],
      [heading('H-1', { css: { desktop: 1 } }), 'content.0.props.css.desktop'],
      [
        { type: 'Button', props: { id: 'B-1', label: 'a', href: 'x', rel: ['follow'] } },
        'content.0.props.rel.0',
      ],
      [
        { type: 'Image', props: { id: 'I-1', image: { fileId: 'x', width: 1, height: 1 } } },
        'content.0.props.image.fileId',
      ],
      [
        { type: 'Image', props: { id: 'I-1', image: { fileId: FILE, width: 0, height: 1 } } },
        'content.0.props.image.width',
      ],
    ];
    for (const [block, path] of cases) {
      expect(problemsOf(validateDocument(page([block])))).toEqual([
        { path, reason: 'invalid-props' },
      ]);
    }
  });

  it('refuses root settings of the wrong kind', () => {
    expect(problemsOf(validateDocument(page([], { title: 'x'.repeat(201) })))).toEqual([
      { path: 'root.props.title', reason: 'invalid-props' },
    ]);
    expect(problemsOf(validateDocument(page([], { classes: [{ id: 'A!', name: 'x' }] })))).toEqual([
      { path: 'root.props.classes.0.id', reason: 'invalid-props' },
    ]);
  });

  it('keeps style values it does not know yet, and drops props no block has', () => {
    const styles = { desktop: { normal: { futureProperty: { value: 1 } } } };
    const check = validateDocument(page([heading('H-1', { styles, puck: { isEditing: true } })]));
    const props = documentOf(check).content[0]?.props;
    expect(props?.styles).toEqual(styles);
    expect(props).not.toHaveProperty('puck');
  });

  it('refuses pages past the limits', () => {
    const many = Array.from({ length: DOCUMENT_LIMITS.blocks + 1 }, (_, index) =>
      heading(`H-${index}`),
    );
    expect(problemsOf(validateDocument(page(many)))).toEqual([
      { path: '', reason: 'too-many-blocks' },
    ]);
    expect(problemsOf(validateDocument(page([nested(DOCUMENT_LIMITS.depth)])))).toEqual([]);
    expect(problemsOf(validateDocument(page([nested(DOCUMENT_LIMITS.depth + 1)])))).toEqual([
      { path: '', reason: 'too-deep' },
    ]);
    const long = {
      type: 'Text',
      props: { id: 'T-1', text: 'x'.repeat(DOCUMENT_LIMITS.bytes) },
    };
    expect(problemsOf(validateDocument(page([long])))).toEqual([{ path: '', reason: 'too-large' }]);
    // Measured in UTF-8, as it travels: 400,000 characters of three bytes each are too many.
    const wide = { type: 'Text', props: { id: 'T-2', text: '漢'.repeat(400_000) } };
    expect(problemsOf(validateDocument(page([wide])))).toEqual([{ path: '', reason: 'too-large' }]);
  });

  it('lists at most 20 problems', () => {
    const bad = Array.from({ length: 30 }, () => ({ type: 'Script', props: { id: 'S-1' } }));
    expect(problemsOf(validateDocument(page(bad)))).toHaveLength(20);
  });

  it('never changes the page it checks', () => {
    const data = page([heading('H-1', { puck: {} })]);
    const copy = structuredClone(data);
    validateDocument(data);
    expect(data).toEqual(copy);
  });
});

describe('documentImages', () => {
  it('lists the files of image blocks and the sharing image once each', () => {
    const image = (id: string, fileId: string) => ({
      type: 'Image',
      props: { id, image: { fileId, width: 10, height: 10 }, alt: '', decorative: true },
    });
    const data = documentOf(
      validateDocument(
        page(
          [
            image('I-1', FILE),
            container('C-1', [image('I-2', OTHER_FILE), image('I-3', FILE)]),
            { type: 'Image', props: { id: 'I-4', image: null } },
          ],
          { ogImage: { fileId: OTHER_FILE, width: 1200, height: 630 } },
        ),
      ),
    );
    expect(documentImages(data)).toEqual([FILE, OTHER_FILE]);
  });
});

describe('withImageSizes', () => {
  it('gives every image and the sharing image the size of its file, without changing the page', () => {
    const data = documentOf(
      validateDocument(
        page(
          [
            container('C-1', [
              {
                type: 'Image',
                props: { id: 'I-1', image: { fileId: FILE, width: 1, height: 1 }, alt: 'a' },
              },
            ]),
          ],
          { ogImage: { fileId: OTHER_FILE, width: 2, height: 2 } },
        ),
      ),
    );
    const copy = structuredClone(data);
    const sized = withImageSizes(
      data,
      new Map([
        [FILE, { width: 1200, height: 800 }],
        [OTHER_FILE, { width: 1200, height: 630 }],
      ]),
    );
    const image = (sized.content[0]?.props.items as { props: { image: unknown } }[])[0]?.props
      .image;
    expect(image).toEqual({ fileId: FILE, width: 1200, height: 800 });
    expect(sized.root.props.ogImage).toEqual({ fileId: OTHER_FILE, width: 1200, height: 630 });
    expect(data).toEqual(copy);
  });
});

describe('the blocks of a sales page (ADR 0043)', () => {
  const item = 'course:0b0f8f0e-6f0a-4c39-9d3c-1c7d4e1f2a3b';
  const page = (...content: unknown[]) => ({ root: { props: {} }, content });

  it('keeps the item another offer shows, and refuses anything that names none', () => {
    const offer = (value: unknown) =>
      validateDocument(
        page({ type: 'Offer', props: { id: 'Offer-1', item: value, label: 'Kup' } }),
      );
    expect(offer(item).ok).toBe(true);
    expect(offer('').ok).toBe(true);
    for (const wrong of ['course:1', 'file:0b0f8f0e-6f0a-4c39-9d3c-1c7d4e1f2a3b', `${item} `, 7]) {
      expect(offer(wrong).ok, String(wrong)).toBe(false);
    }
  });

  it('refuses more other items than a visit reads', () => {
    const offers = (count: number) =>
      page(
        ...Array.from({ length: count }, (_, index) => ({
          type: 'Offer',
          props: { id: `Offer-${index}`, item: `${item.slice(0, -2)}${10 + index}` },
        })),
      );
    expect(validateDocument(offers(DOCUMENT_LIMITS.offers)).ok).toBe(true);
    expect(validateDocument(offers(DOCUMENT_LIMITS.offers + 1)).ok).toBe(false);
  });

  it('names the other items a page offers, each once, nested ones too', () => {
    const check = validateDocument(
      page(
        { type: 'Offer', props: { id: 'Offer-1', item: '' } },
        {
          type: 'Container',
          props: {
            id: 'C-1',
            items: [
              { type: 'Offer', props: { id: 'Offer-2', item } },
              { type: 'Offer', props: { id: 'Offer-3', item } },
              { type: 'Program', props: { id: 'Program-1' } },
            ],
          },
        },
      ),
    );
    expect(check.ok && offeredItems(check.document)).toEqual([item]);
  });
});

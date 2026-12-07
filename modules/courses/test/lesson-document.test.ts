import { BLOCK_TYPES, type PageDocument } from '@openeduro/page-document/document';
import { describe, expect, it } from 'vitest';
import { checkLessonDocument, lessonBlockProblems } from '../src/lesson-document';
import { LESSON_BLOCK_TYPES, hasLessonContent } from '../src/rules';

// A lesson's content is a builder document (PLAN 2.3c): the pages' blocks, classes and custom CSS, but the lesson's
// title is its h1 and it has no search engine fields of its own.

const block = (type: string, id: string, props: Record<string, unknown> = {}) => ({
  type,
  props: { id, ...props },
});
const lesson = (content: unknown[], root: Record<string, unknown> = {}) => ({
  root: { props: root },
  content,
});

describe('a lesson document (PLAN 2.3c)', () => {
  it('allows the blocks pages have today, as an explicit list', () => {
    expect(LESSON_BLOCK_TYPES).toEqual([
      'Container',
      'Heading',
      'Text',
      'Quote',
      'DefinitionList',
      'Divider',
      'Table',
      'Details',
      'Icon',
      'Button',
      'Image',
    ]);
    expect(LESSON_BLOCK_TYPES.every((type) => BLOCK_TYPES.includes(type))).toBe(true);
  });

  it('keeps blocks, headings from h2 down, classes and custom CSS', () => {
    const raw = lesson(
      [
        block('Heading', 'H-1', { text: 'Wstęp', level: 'h2', classes: ['c-lead'] }),
        block('Container', 'C-1', {
          items: [
            block('Heading', 'H-2', { text: 'Szczegóły', level: 'h3' }),
            block('Text', 'T-1', { text: '<p>Treść</p>', css: { desktop: 'color: red;' } }),
          ],
        }),
        // A heading without a level renders as h2.
        block('Heading', 'H-3', { text: 'Bez poziomu' }),
      ],
      {
        classes: [{ id: 'c-lead', name: 'Wstęp' }],
        css: '.oe-page { gap: 1rem; }',
      },
    );

    const check = checkLessonDocument(raw);

    expect(check.ok).toBe(true);
    if (!check.ok) return;
    expect(check.document.root.props).toEqual({
      classes: [{ id: 'c-lead', name: 'Wstęp' }],
      css: '.oe-page { gap: 1rem; }',
    });
    expect(check.document.content.map((each) => each.props.id)).toEqual(['H-1', 'C-1', 'H-3']);
  });

  it('drops the search engine fields of a page: a lesson has none of its own', () => {
    const check = checkLessonDocument(
      lesson([block('Text', 'T-1', { text: 'x' })], {
        title: 'Tytuł',
        description: 'Opis',
        // Dropped before the check, so even a value a page would refuse does not refuse the lesson.
        ogImage: { fileId: 'not-a-file', width: 0, height: 0 },
        noindex: true,
        css: '.a { color: red; }',
      }),
    );

    expect(check).toEqual({
      ok: true,
      document: {
        root: { props: { css: '.a { color: red; }' } },
        content: [{ type: 'Text', props: { id: 'T-1', text: 'x' } }],
      },
    });
  });

  it('refuses an h1 heading anywhere, saying where: the lesson title is the h1', () => {
    const check = checkLessonDocument(
      lesson([
        block('Heading', 'H-1', { text: 'Tytuł', level: 'h1' }),
        block('Details', 'D-1', {
          summary: 'Więcej',
          items: [block('Text', 'T-1'), block('Heading', 'H-2', { level: 'h1' })],
        }),
      ]),
    );

    expect(check).toEqual({
      ok: false,
      problems: [
        { path: 'content.0.props.level', reason: 'invalid-props' },
        { path: 'content.1.props.items.1.props.level', reason: 'invalid-props' },
      ],
    });
  });

  it('refuses blocks outside the allowed list, nested ones included, saying where', () => {
    const document: PageDocument = {
      root: { props: {} },
      content: [
        { type: 'Text', props: { id: 'T-1' } },
        {
          type: 'Container',
          props: { id: 'C-1', items: [{ type: 'Button', props: { id: 'B-1' } }] },
        },
      ],
    };

    expect(lessonBlockProblems(document, ['Text', 'Container'])).toEqual([
      { path: 'content.1.props.items.0', reason: 'unknown-block' },
    ]);
    expect(lessonBlockProblems(document, ['Text'])).toEqual([
      { path: 'content.1', reason: 'unknown-block' },
      { path: 'content.1.props.items.0', reason: 'unknown-block' },
    ]);
  });

  it('refuses what any page document refuses', () => {
    expect(checkLessonDocument(lesson([block('constructor', 'x')]))).toEqual({
      ok: false,
      problems: [{ path: 'content.0', reason: 'unknown-block' }],
    });
    expect(checkLessonDocument('nope')).toMatchObject({ ok: false });
  });

  it('counts as content once it has a block', () => {
    expect(hasLessonContent(null)).toBe(false);
    expect(hasLessonContent({ root: { props: {} }, content: [] })).toBe(false);
    expect(
      hasLessonContent({ root: { props: {} }, content: [{ type: 'Divider', props: { id: 'D' } }] }),
    ).toBe(true);
  });
});

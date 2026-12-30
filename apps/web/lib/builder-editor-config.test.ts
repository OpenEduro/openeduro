import {
  LESSON_BLOCK_TYPES,
  LESSON_HEADING_LEVELS,
  LESSON_ROOT_FIELDS,
} from '@openeduro/courses/rules';
import { HEADING_LEVELS } from '@openeduro/page-document/content';
import { describe, expect, it } from 'vitest';
import en from '../messages/en.json';
import pl from '../messages/pl.json';
import { editorConfig } from '@openeduro/theme-sdk/builder/editor-config';
import { builderOutline, variantKey } from '@openeduro/theme-sdk/builder/editor-fields';

// PLAN 2.3c, ADR 0031: the editor's lesson variant. A lesson keeps only its classes and CSS (its course's pages carry
// the search engine fields), starts its headings at h2 (the lesson's title is the h1) and offers only the blocks
// lessons allow, so a block added to pages later never shows up in lessons on its own. The page variant is the
// default and stays as it was.

const t = (key: string) => key;
const levelOptions = (variant?: 'page' | 'lesson') => {
  const config = variant ? editorConfig(t, variant) : editorConfig(t);
  const level = config.components.Heading.fields?.level;
  return level?.type === 'select' ? level.options.map((option) => option.value) : [];
};
const offered = (variant: 'page' | 'lesson') => {
  const config = editorConfig(t, variant);
  return {
    components: Object.keys(config.components),
    categories: Object.values(config.categories ?? {}).flatMap(
      (category) => category.components ?? [],
    ),
  };
};

describe('editorConfig, page variant (the default)', () => {
  it('keeps the page’s settings, every heading level and every block', () => {
    const config = editorConfig(t);
    expect(Object.keys(config.root?.fields ?? {})).toEqual([
      'title',
      'description',
      'classes',
      'css',
      'ogImage',
      'noindex',
    ]);
    expect(levelOptions()).toEqual([...HEADING_LEVELS]);
    expect(levelOptions('page')).toEqual([...HEADING_LEVELS]);
    expect(offered('page').categories.sort()).toEqual(Object.keys(config.components).sort());
  });
});

describe('editorConfig, lesson variant', () => {
  const config = editorConfig(t, 'lesson');

  it('keeps only a lesson’s settings: its classes and CSS', () => {
    expect(Object.keys(config.root?.fields ?? {})).toEqual([...LESSON_ROOT_FIELDS]);
  });

  it('offers headings from h2, a new one at h2', () => {
    expect(levelOptions('lesson')).toEqual([...LESSON_HEADING_LEVELS]);
    expect(config.components.Heading.defaultProps?.level).toBe('h2');
  });

  it('lists only the blocks lessons allow, in the block list and its categories', () => {
    const { components, categories } = offered('lesson');
    const allowed: readonly string[] = LESSON_BLOCK_TYPES;
    expect(components.filter((type) => !allowed.includes(type))).toEqual([]);
    expect(categories.filter((type) => !allowed.includes(type))).toEqual([]);
    expect(categories.sort()).toEqual([...LESSON_BLOCK_TYPES].sort());
  });
});

describe('the heading outline of each variant', () => {
  const heading = (id: string, level: string, text: string) => ({
    type: 'Heading',
    props: { id, level, text },
  });
  const data = {
    root: { props: {} },
    content: [heading('A', 'h1', 'Wstęp'), heading('B', 'h3', 'Szczegół')],
  };

  it('checks a page as it is: its h1 and the levels below it', () => {
    expect(builderOutline(data, 'page')).toEqual({
      headings: [
        { id: 'A', level: 1, text: 'Wstęp' },
        { id: 'B', level: 3, text: 'Szczegół' },
      ],
      warnings: [{ kind: 'skippedLevel', id: 'B', from: 1, to: 3 }],
    });
  });

  it('checks a lesson as its students get it: a stored h1 shows as h2, under the lesson’s title', () => {
    expect(builderOutline(data, 'lesson')).toEqual({
      headings: [
        { id: 'A', level: 2, text: 'Wstęp' },
        { id: 'B', level: 3, text: 'Szczegół' },
      ],
      warnings: [],
    });
    const twoH1 = {
      root: { props: {} },
      content: [heading('A', 'h1', 'A'), heading('B', 'h1', 'B')],
    };
    expect(builderOutline(twoH1, 'lesson').warnings).toEqual([]);
  });
});

describe('the builder’s wording of each variant', () => {
  /** The dotted paths of a message tree's texts. */
  const leaves = (node: unknown, path: string[] = []): string[] =>
    typeof node === 'object' && node !== null
      ? Object.entries(node).flatMap(([key, value]) => leaves(value, [...path, key]))
      : [path.join('.')];
  const hasIn = (messages: unknown) => (key: string) => leaves(messages).includes(key);

  it('says “lekcja” where a page says “strona”, and keeps every other text', () => {
    const has = hasIn(pl.builder);
    for (const key of [
      'puck.label-page',
      'customCss.page',
      'customCss.pageHint',
      'insert.end',
      'insert.hint',
      'classes.pageTitle',
      'outline.none',
      'a11y.previewTitle',
    ]) {
      expect(variantKey(key, 'lesson', has)).toBe(`lesson.${key}`);
      expect(variantKey(key, 'page', has)).toBe(key);
    }
    expect(variantKey('insert.after', 'lesson', has)).toBe('insert.after');
    expect(pl.builder.lesson.customCss.page).toBe('CSS lekcji');
    expect(en.builder.lesson.customCss.page).toBe('Lesson CSS');
  });

  it('words a lesson only in texts a page has, in both languages', () => {
    for (const messages of [pl.builder, en.builder]) {
      const own = leaves(messages.lesson);
      expect(own.filter((key) => !hasIn(messages)(key))).toEqual([]);
      expect(own.sort()).toEqual(leaves(pl.builder.lesson).sort());
    }
  });
});

import { describe, expect, it } from 'vitest';
import { headingOutline } from './page-outline';

// PLAN 1.10 (B2), ADR 0022: the page's headings in order, with what search engines and screen readers would miss.

const heading = (id: string, level: string, text: string) => ({
  type: 'Heading',
  props: { id, level, text },
});
const container = (id: string, items: unknown[]) => ({ type: 'Container', props: { id, items } });

describe('headingOutline', () => {
  it('lists the headings in page order, also inside containers', () => {
    const { headings, warnings } = headingOutline({
      content: [
        container('Container-1', [heading('H-1', 'h1', 'Kurs'), heading('H-2', 'h2', 'Program')]),
        heading('H-3', 'h3', 'Moduł 1'),
      ],
    });

    expect(headings).toEqual([
      { id: 'H-1', level: 1, text: 'Kurs' },
      { id: 'H-2', level: 2, text: 'Program' },
      { id: 'H-3', level: 3, text: 'Moduł 1' },
    ]);
    expect(warnings).toEqual([]);
  });

  it('warns about a page without an h1, or with more than one', () => {
    expect(headingOutline({ content: [heading('H-1', 'h2', 'a')] }).warnings).toEqual([
      { kind: 'noH1' },
    ]);
    expect(
      headingOutline({ content: [heading('H-1', 'h1', 'a'), heading('H-2', 'h1', 'b')] }).warnings,
    ).toEqual([{ kind: 'manyH1', count: 2 }]);
  });

  it('warns about a skipped level, going deeper only', () => {
    const { warnings } = headingOutline({
      content: [
        heading('H-1', 'h1', 'a'),
        heading('H-2', 'h3', 'b'),
        heading('H-3', 'h2', 'c'),
        heading('H-4', 'h4', 'd'),
      ],
    });

    expect(warnings).toEqual([
      { kind: 'skippedLevel', id: 'H-2', from: 1, to: 3 },
      { kind: 'skippedLevel', id: 'H-4', from: 2, to: 4 },
    ]);
  });

  it('reads an unknown level as h2, as the page renders it, and is empty for anything else', () => {
    expect(headingOutline({ content: [heading('H-1', 'h9', 'a')] }).headings).toEqual([
      { id: 'H-1', level: 2, text: 'a' },
    ]);
    expect(headingOutline(null)).toEqual({ headings: [], warnings: [] });
  });
});

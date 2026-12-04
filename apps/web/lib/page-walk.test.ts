import { describe, expect, it } from 'vitest';
import { mapBlocks, walkBlocks, type Block } from './page-walk';

// PLAN 1.10 (B2), ADR 0022: one walk over a stored (untrusted) page, for the stylesheet, the heading structure and
// the copy the editor gets.

const block = (type: string, props: Record<string, unknown> = {}) => ({ type, props });
const types = (data: unknown) => {
  const seen: string[] = [];
  walkBlocks(data, ({ type }) => seen.push(type));
  return seen;
};
const nested = (depth: number): unknown =>
  depth === 0 ? block('Leaf') : block('Box', { items: [nested(depth - 1)] });

describe('walkBlocks', () => {
  it('visits the blocks and the blocks in their slots in page order', () => {
    const data = {
      content: [
        block('A', { items: [block('B'), block('C', { items: [block('D')] })] }),
        block('E'),
      ],
    };
    expect(types(data)).toEqual(['A', 'B', 'C', 'D', 'E']);
  });

  it('skips what is not a block', () => {
    expect(
      types({ content: [null, 'x', { type: 1, props: {} }, { type: 'A' }, block('B')] }),
    ).toEqual(['B']);
    expect(types(null)).toEqual([]);
    expect(types({ content: 'x' })).toEqual([]);
  });

  it('counts blocks, not table rows, towards the block limit', () => {
    const rows = Array.from({ length: 200 }, () => ({ cells: [{ text: 'x' }] }));
    const tables = Array.from({ length: 15 }, () => block('Table', { rows }));
    expect(types({ content: [...tables, block('Heading')] }).at(-1)).toBe('Heading');
  });

  it('stops after 2000 blocks and 32 levels', () => {
    expect(types({ content: Array.from({ length: 2500 }, () => block('A')) })).toHaveLength(2000);
    expect(types({ content: [nested(40)] })).toHaveLength(33);
  });

  it('stops after 20,000 list items of any kind', () => {
    const rows = Array.from({ length: 25_000 }, () => ({}));
    expect(types({ content: [block('Table', { rows }), block('Heading')] })).toEqual(['Table']);
  });
});

describe('mapBlocks', () => {
  const upper = ({ props }: Block) => ({
    ...props,
    ...(typeof props.text === 'string' ? { text: props.text.toUpperCase() } : {}),
  });

  it('gives a copy with every block’s props mapped, nested ones too', () => {
    const data = {
      root: { props: { title: 't' } },
      content: [block('A', { text: 'a', items: [block('B', { text: 'b' })] })],
    };
    const copy = mapBlocks(data, upper);
    expect(copy).toEqual({
      root: { props: { title: 't' } },
      content: [block('A', { text: 'A', items: [block('B', { text: 'B' })] })],
    });
    expect(data.content[0]?.props.text).toBe('a');
  });

  it('keeps other lists in props, such as table rows, as they are', () => {
    const rows = [{ cells: [{ text: 'x' }] }];
    expect(mapBlocks({ content: [block('Table', { rows })] }, upper)).toEqual({
      content: [block('Table', { rows })],
    });
  });

  it('leaves out what is past the limits and the legacy zones, as such a page is never saved', () => {
    const copy = mapBlocks(
      {
        content: Array.from({ length: 2500 }, () => block('A')),
        zones: { 'x:y': [block('Text')] },
      },
      upper,
    );
    expect(copy).toEqual({ content: Array.from({ length: 2000 }, () => block('A')) });
    expect(types(mapBlocks({ content: [nested(40)] }, upper))).toHaveLength(33);
  });

  it('gives anything that is not a page back as an empty page', () => {
    expect(mapBlocks(null, upper)).toEqual({ content: [] });
  });
});

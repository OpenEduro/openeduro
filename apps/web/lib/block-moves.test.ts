import { describe, expect, it } from 'vitest';
import { ROOT_ZONE, insertPlace, locateBlock, movesFor } from './block-moves';

// PLAN 1.10 (B3), ADR 0019 and 0024: inserting and moving blocks without dragging (WCAG 2.5.7). The places are
// Puck's zones: `root:default-zone` for the page, `<block id>:<slot>` inside a container.

const block = (id: string, props: Record<string, unknown> = {}) => ({
  type: id.split('-')[0] ?? id,
  props: { id, ...props },
});
const container = (id: string, items: unknown[]) => block(id, { items });
const slotOf = (type: string) => (type === 'Container' || type === 'Details' ? 'items' : undefined);

const page = {
  root: { props: {} },
  content: [
    block('Heading-1'),
    container('Container-1', [block('Text-1'), block('Text-2')]),
    block('Text-3'),
    container('Container-2', []),
  ],
};

describe('insertPlace', () => {
  it('puts a block at the end of the selected container', () => {
    expect(insertPlace(page, block('Container-1'), slotOf)).toEqual({
      place: { zone: 'Container-1:items', index: 2 },
      relation: 'inside',
      anchorId: 'Container-1',
    });
  });

  it('puts a block after the selected block, in its own list', () => {
    expect(insertPlace(page, block('Text-1'), slotOf)).toEqual({
      place: { zone: 'Container-1:items', index: 1 },
      relation: 'after',
      anchorId: 'Text-1',
    });
  });

  it('puts a block at the end of the page when nothing is selected or the selection is gone', () => {
    const end = { place: { zone: ROOT_ZONE, index: 4 }, relation: 'end' };
    expect(insertPlace(page, null, slotOf)).toEqual(end);
    expect(insertPlace(page, block('Text-404'), slotOf)).toEqual(end);
  });
});

describe('movesFor', () => {
  it('moves a block up and down within its list, and into the container above it', () => {
    expect(movesFor(page, 'Text-3', slotOf)).toEqual({
      up: {
        sourceZone: ROOT_ZONE,
        sourceIndex: 2,
        destinationZone: ROOT_ZONE,
        destinationIndex: 1,
      },
      down: {
        sourceZone: ROOT_ZONE,
        sourceIndex: 2,
        destinationZone: ROOT_ZONE,
        destinationIndex: 3,
      },
      into: {
        sourceZone: ROOT_ZONE,
        sourceIndex: 2,
        destinationZone: 'Container-1:items',
        destinationIndex: 2,
      },
    });
  });

  it('moves a block out of its container, right after it', () => {
    expect(movesFor(page, 'Text-1', slotOf)).toEqual({
      down: {
        sourceZone: 'Container-1:items',
        sourceIndex: 0,
        destinationZone: 'Container-1:items',
        destinationIndex: 1,
      },
      out: {
        sourceZone: 'Container-1:items',
        sourceIndex: 0,
        destinationZone: ROOT_ZONE,
        destinationIndex: 2,
      },
    });
  });

  it('offers no move into a block that is not a container, and nothing for an unknown block', () => {
    expect(movesFor(page, 'Container-1', slotOf).into).toBeUndefined();
    expect(movesFor(page, 'Heading-1', slotOf)).toEqual({
      down: {
        sourceZone: ROOT_ZONE,
        sourceIndex: 0,
        destinationZone: ROOT_ZONE,
        destinationIndex: 1,
      },
    });
    expect(movesFor(page, 'Text-404', slotOf)).toEqual({});
  });

  it('reads an untrusted page without failing', () => {
    expect(movesFor({ content: [null, 'x', { type: 'Text' }] }, 'Text-1', slotOf)).toEqual({});
    expect(insertPlace(null, null, slotOf)).toEqual({
      place: { zone: ROOT_ZONE, index: 0 },
      relation: 'end',
    });
  });
});

describe('locateBlock', () => {
  it('gives the zone, place and length of the list a block is in, for the announcement', () => {
    expect(locateBlock(page, 'Text-2', slotOf)).toEqual({
      zone: 'Container-1:items',
      index: 1,
      count: 2,
    });
    expect(locateBlock(page, 'Text-3', slotOf)).toEqual({ zone: ROOT_ZONE, index: 2, count: 4 });
    expect(locateBlock(page, 'Text-404', slotOf)).toBeUndefined();
  });
});

/**
 * Inserting and moving a block without dragging (PLAN 1.10 B3, ADR 0019 and 0024; WCAG 2.5.7). Places are Puck's
 * zones: the page's list is `root:default-zone`, a container's list is `<its id>:<its slot>`. The moves are Puck's
 * `move` actions; with up, down, out of a container and into the container above, every place can be reached.
 */

export const ROOT_ZONE = 'root:default-zone';

/** The slot a kind of block keeps its children in, if it is a container. */
export type SlotOf = (type: string) => string | undefined;

export interface Place {
  zone: string;
  index: number;
}

export interface Move {
  sourceZone: string;
  sourceIndex: number;
  destinationZone: string;
  destinationIndex: number;
}

export interface Moves {
  up?: Move;
  down?: Move;
  /** Out of its container, right after it. */
  out?: Move;
  /** Into the container just above it, at its end. */
  into?: Move;
}

interface Block {
  type: string;
  props: Record<string, unknown> & { id: string };
}

/** Like the page walk's limit (`page-walk.ts`): deeper blocks are not shown, so they are not looked for. */
const MAX_DEPTH = 32;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isBlock = (value: unknown): value is Block =>
  isRecord(value) &&
  typeof value.type === 'string' &&
  isRecord(value.props) &&
  typeof value.props.id === 'string';

const pageContent = (data: unknown): unknown[] =>
  isRecord(data) && Array.isArray(data.content) ? data.content : [];

function childrenOf(block: Block, slotOf: SlotOf): { zone: string; list: unknown[] } | undefined {
  const slot = slotOf(block.type);
  if (slot === undefined) return undefined;
  const list = block.props[slot];
  return { zone: `${block.props.id}:${slot}`, list: Array.isArray(list) ? list : [] };
}

interface Found extends Place {
  list: unknown[];
  /** The container the block is in, where it sits in its own list. */
  parent?: Place;
}

function find(
  list: unknown[],
  zone: string,
  id: string,
  slotOf: SlotOf,
  parent: Place | undefined,
  depth: number,
): Found | undefined {
  if (depth > MAX_DEPTH) return undefined;
  for (const [index, item] of list.entries()) {
    if (!isBlock(item)) continue;
    if (item.props.id === id) return { zone, index, list, ...(parent ? { parent } : {}) };
    const children = childrenOf(item, slotOf);
    const found =
      children && find(children.list, children.zone, id, slotOf, { zone, index }, depth + 1);
    if (found) return found;
  }
  return undefined;
}

export interface Insertion {
  place: Place;
  /** Where the block goes, for the announcement: into a container, after a block, or at the end of the page. */
  relation: 'inside' | 'after' | 'end';
  anchorId?: string;
}

/** Into the selected container, at its end; after another selected block; else at the end of the page. */
export function insertPlace(
  data: unknown,
  selected: { type: string; props: Record<string, unknown> } | null,
  slotOf: SlotOf,
): Insertion {
  const content = pageContent(data);
  const id = selected?.props.id;
  const found =
    typeof id === 'string' ? find(content, ROOT_ZONE, id, slotOf, undefined, 0) : undefined;
  if (!found || typeof id !== 'string') {
    return { place: { zone: ROOT_ZONE, index: content.length }, relation: 'end' };
  }
  const block = found.list[found.index];
  const children = isBlock(block) ? childrenOf(block, slotOf) : undefined;
  if (children) {
    return {
      place: { zone: children.zone, index: children.list.length },
      relation: 'inside',
      anchorId: id,
    };
  }
  return { place: { zone: found.zone, index: found.index + 1 }, relation: 'after', anchorId: id };
}

/** The moves a block allows where it is now. */
export function movesFor(data: unknown, id: string, slotOf: SlotOf): Moves {
  const found = find(pageContent(data), ROOT_ZONE, id, slotOf, undefined, 0);
  if (!found) return {};
  const { zone, index, list, parent } = found;
  const from = { sourceZone: zone, sourceIndex: index };
  const above = list[index - 1];
  const intoAbove = index > 0 && isBlock(above) ? childrenOf(above, slotOf) : undefined;
  return {
    ...(index > 0 ? { up: { ...from, destinationZone: zone, destinationIndex: index - 1 } } : {}),
    ...(index < list.length - 1
      ? { down: { ...from, destinationZone: zone, destinationIndex: index + 1 } }
      : {}),
    ...(parent
      ? { out: { ...from, destinationZone: parent.zone, destinationIndex: parent.index + 1 } }
      : {}),
    ...(intoAbove
      ? {
          into: {
            ...from,
            destinationZone: intoAbove.zone,
            destinationIndex: intoAbove.list.length,
          },
        }
      : {}),
  };
}

/** Where a block is: its list's zone, its place in the list and the list's length (for an announcement). */
export function locateBlock(
  data: unknown,
  id: string,
  slotOf: SlotOf,
): { zone: string; index: number; count: number } | undefined {
  const found = find(pageContent(data), ROOT_ZONE, id, slotOf, undefined, 0);
  return found ? { zone: found.zone, index: found.index, count: found.list.length } : undefined;
}

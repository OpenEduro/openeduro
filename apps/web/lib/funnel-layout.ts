import { START_SLOT, stepIn, type Slot } from '@openeduro/funnels/edit';
import type { FunnelDefinition, FunnelStep } from '@openeduro/funnels/rules';

// Where the funnel editor's canvas draws what (ADR 0050): the tree top-down, a condition's branches side by side.

export const NODE_WIDTH = 264;
export const NODE_HEIGHT = 84;
export const PLUS_SIZE = 32;
export const END_WIDTH = 96;
export const END_HEIGHT = 32;
/** The room between two nodes, with the "+" in its middle. */
const ROW_GAP = 72;
const BRANCH_GAP = 40;

interface Placed {
  id: string;
  /** The top left corner. */
  x: number;
  y: number;
}
export type LayoutNode =
  | (Placed & { kind: 'entry' })
  | (Placed & { kind: 'step'; step: FunnelStep })
  | (Placed & { kind: 'plus'; slot: Slot })
  | (Placed & { kind: 'end' });
export interface LayoutEdge {
  source: string;
  target: string;
}

export const ENTRY_NODE = 'entry';
export const stepNode = (id: string) => `step:${id}`;
export const plusNode = ({ after, branch }: Slot) => `plus:${after ?? ''}:${branch}`;

/** Every node in the order it is read (a step, then what follows it; "yes" before "no"), and the lines between. */
export function funnelLayout(definition: FunnelDefinition): {
  nodes: LayoutNode[];
  edges: LayoutEdge[];
} {
  const byId = new Map(definition.steps.map((step) => [step.id, step]));
  const stepOf = (slot: Slot) => byId.get(stepIn(definition, slot) ?? '');
  const widths = new Map<string, number>();
  const nodes: LayoutNode[] = [];
  const edges: LayoutEdge[] = [];

  const branches = ({ id }: FunnelStep): [Slot, Slot] => [
    { after: id, branch: 'yes' },
    { after: id, branch: 'no' },
  ];
  /** How wide the slot's step is with all below it. */
  function width(slot: Slot): number {
    const step = stepOf(slot);
    if (!step || step.type === 'goto') return NODE_WIDTH;
    const known = widths.get(step.id);
    if (known !== undefined) return known;
    const [yes, no] = branches(step);
    const value =
      step.type === 'condition'
        ? width(yes) + BRANCH_GAP + width(no)
        : width({ after: step.id, branch: 'next' });
    widths.set(step.id, value);
    return value;
  }

  /** Draws the "+" of the slot and what is in it, from `top` down, in the middle of its width. */
  function place(slot: Slot, from: string, left: number, top: number): void {
    const middle = left + width(slot) / 2;
    const plus = plusNode(slot);
    nodes.push({
      kind: 'plus',
      id: plus,
      slot,
      x: middle - PLUS_SIZE / 2,
      y: top + (ROW_GAP - PLUS_SIZE) / 2,
    });
    edges.push({ source: from, target: plus });
    const y = top + ROW_GAP;
    const step = stepOf(slot);
    if (!step) {
      const id = `end:${plus}`;
      nodes.push({ kind: 'end', id, x: middle - END_WIDTH / 2, y });
      edges.push({ source: plus, target: id });
      return;
    }
    const id = stepNode(step.id);
    nodes.push({ kind: 'step', id, step, x: middle - NODE_WIDTH / 2, y });
    edges.push({ source: plus, target: id });
    const below = y + NODE_HEIGHT;
    if (step.type === 'goto') return;
    if (step.type !== 'condition') {
      place({ after: step.id, branch: 'next' }, id, left, below);
      return;
    }
    const [yes, no] = branches(step);
    place(yes, id, left, below);
    place(no, id, left + width(yes) + BRANCH_GAP, below);
  }

  nodes.push({ kind: 'entry', id: ENTRY_NODE, x: width(START_SLOT) / 2 - NODE_WIDTH / 2, y: 0 });
  place(START_SLOT, ENTRY_NODE, 0, NODE_HEIGHT);
  return { nodes, edges };
}

/** The "+" nearest to the middle of a dragged step, no further than a step's size. */
export function nearestPlus<P extends { x: number; y: number }>(
  dragged: { x: number; y: number },
  places: readonly P[],
): P | null {
  const centre = { x: dragged.x + NODE_WIDTH / 2, y: dragged.y + NODE_HEIGHT / 2 };
  let best: { place: P; distance: number } | null = null;
  for (const place of places) {
    const dx = Math.abs(place.x + PLUS_SIZE / 2 - centre.x);
    const dy = Math.abs(place.y + PLUS_SIZE / 2 - centre.y);
    if (dx > NODE_WIDTH / 2 || dy > NODE_HEIGHT) continue;
    const distance = Math.hypot(dx, dy);
    if (!best || distance < best.distance) best = { place, distance };
  }
  return best?.place ?? null;
}

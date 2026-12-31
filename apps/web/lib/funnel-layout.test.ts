import {
  insertStep,
  newStep,
  slotsOf,
  START_SLOT,
  templateDefinition,
} from '@openeduro/funnels/edit';
import { EMPTY_FUNNEL, FUNNEL_STEPS_MAX } from '@openeduro/funnels/rules';
import { describe, expect, it } from 'vitest';
import {
  END_HEIGHT,
  END_WIDTH,
  NODE_HEIGHT,
  NODE_WIDTH,
  PLUS_SIZE,
  funnelLayout,
  nearestPlus,
  type LayoutNode,
} from './funnel-layout';

const SIZES = {
  entry: [NODE_WIDTH, NODE_HEIGHT],
  step: [NODE_WIDTH, NODE_HEIGHT],
  plus: [PLUS_SIZE, PLUS_SIZE],
  end: [END_WIDTH, END_HEIGHT],
} as const;
const overlap = (a: LayoutNode, b: LayoutNode) => {
  const [aw, ah] = SIZES[a.kind];
  const [bw, bh] = SIZES[b.kind];
  return a.x < b.x + bw && b.x < a.x + aw && a.y < b.y + bh && b.y < a.y + ah;
};

describe('the funnel’s canvas (ADR 0050)', () => {
  it('shows an empty funnel as its entry, one "+" and the end', () => {
    expect(funnelLayout(EMPTY_FUNNEL).nodes.map(({ kind }) => kind)).toEqual([
      'entry',
      'plus',
      'end',
    ]);
  });

  it.each([
    'material-to-course',
    // Its first step waits, with two branches as a condition has.
    'course-to-next',
    'come-back',
  ] as const)('draws every step and place of %s once, in reading order, apart', (template) => {
    const definition = templateDefinition(template);
    const { nodes, edges } = funnelLayout(definition);
    expect(nodes.flatMap((node) => (node.kind === 'step' ? [node.step.id] : []))).toEqual(
      definition.steps.map(({ id }) => id),
    );
    expect(nodes.flatMap((node) => (node.kind === 'plus' ? [node.slot] : []))).toEqual(
      slotsOf(definition),
    );
    expect(edges).toHaveLength(nodes.length - 1);
    for (const [index, node] of nodes.entries()) {
      for (const other of nodes.slice(index + 1)) expect(overlap(node, other)).toBe(false);
    }
  });

  it('draws no place after a step that leads elsewhere (ADR 0054)', () => {
    const definition = insertStep(EMPTY_FUNNEL, START_SLOT, newStep('move', 'm'));
    expect(funnelLayout(definition).nodes.map(({ kind }) => kind)).toEqual([
      'entry',
      'plus',
      'step',
    ]);
  });

  it('keeps nested conditions apart', () => {
    let definition = EMPTY_FUNNEL;
    for (let index = 0; index < 7; index += 1) {
      for (const slot of slotsOf(definition).filter((_, at) => at % 2 === 0)) {
        definition = insertStep(
          definition,
          slot,
          newStep('condition', `c${definition.steps.length}`),
        );
      }
    }
    const { nodes } = funnelLayout(definition);
    const steps = nodes.filter(({ kind }) => kind === 'step');
    expect(steps.length).toBeGreaterThan(20);
    expect(steps.length).toBeLessThanOrEqual(FUNNEL_STEPS_MAX);
    for (const [index, node] of steps.entries()) {
      for (const other of steps.slice(index + 1)) expect(overlap(node, other)).toBe(false);
    }
  });

  it('drops a step on the nearest "+", or nowhere when none is near', () => {
    const { nodes } = funnelLayout(insertStep(EMPTY_FUNNEL, START_SLOT, newStep('wait', 'a')));
    const places = nodes.filter((node) => node.kind === 'plus');
    const [first, second] = places;
    const over = (plus: LayoutNode | undefined) => ({
      x: (plus?.x ?? 0) + PLUS_SIZE / 2 - NODE_WIDTH / 2 + 20,
      y: (plus?.y ?? 0) + PLUS_SIZE / 2 - NODE_HEIGHT / 2 + 10,
    });
    expect(nearestPlus(over(first), places)).toBe(first);
    expect(nearestPlus(over(second), places)).toBe(second);
    expect(nearestPlus({ x: 2000, y: 0 }, places)).toBeNull();
  });
});

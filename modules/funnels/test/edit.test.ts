import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  canInsert,
  canMove,
  insertStep,
  moveStep,
  newStep,
  removeStep,
  slotsOf,
  templateDefinition,
  updateStep,
  type Slot,
} from '../src/edit';
import {
  EMPTY_FUNNEL,
  FUNNEL_SCHEMA,
  FUNNEL_STEPS_MAX,
  isFork,
  type FunnelDefinition,
  tagOf,
  type FunnelStep,
} from '../src/rules';

// The canvas editor's changes to a funnel (ADR 0050): whatever is done, the steps stay a tree the module accepts.

const at = (after: string | null, branch: Slot['branch'] = 'next'): Slot => ({ after, branch });
const wait = (id: string, next: string | null = null): FunnelStep => ({
  id,
  type: 'wait',
  amount: 1,
  unit: 'days',
  workdays: false,
  next,
});
const condition = (id: string, yes: string | null, no: string | null): FunnelStep => ({
  id,
  type: 'condition',
  rule: { kind: 'marketing-consent' },
  yes,
  no,
});
const goto = (id: string, target: string | null): FunnelStep => ({ id, type: 'goto', target });
const funnel = (start: string | null, ...steps: FunnelStep[]): FunnelDefinition => ({
  ...EMPTY_FUNNEL,
  start,
  steps,
});

/** The tree in one line: `a > c(yes: b | no: -)`; `-` is the end. */
function draw(definition: FunnelDefinition, id = definition.start): string {
  const step = definition.steps.find((each) => each.id === id);
  if (!step) return '-';
  if (step.type === 'goto') return `${step.id}->${step.target ?? '?'}`;
  if (step.type === 'move') return `${step.id}=>${step.funnelId ?? '?'}`;
  if (isFork(step)) {
    return `${step.id}(${draw(definition, step.yes)} | ${draw(definition, step.no)})`;
  }
  return `${step.id} > ${draw(definition, step.next)}`;
}
const valid = (definition: FunnelDefinition) => {
  expect(FUNNEL_SCHEMA.safeParse(definition).success).toBe(true);
  return definition;
};

/** a > c(b > - | n->a) */
const BRANCHED = funnel('a', wait('a', 'c'), condition('c', 'b', 'n'), wait('b'), goto('n', 'a'));

describe('inserting a step', () => {
  it('starts an empty funnel', () => {
    expect(draw(valid(insertStep(EMPTY_FUNNEL, at(null), newStep('page', 'p'))))).toBe('p > -');
  });

  it('puts it between two steps', () => {
    const result = valid(insertStep(funnel('a', wait('a', 'b'), wait('b')), at('a'), wait('x')));
    expect(draw(result)).toBe('a > x > b > -');
    expect(result.steps.map(({ id }) => id)).toEqual(['a', 'x', 'b']);
  });

  it('puts it on a branch', () => {
    expect(draw(valid(insertStep(BRANCHED, at('c', 'yes'), wait('x'))))).toBe(
      'a > c(x > b > - | n->a)',
    );
  });

  it('leads what follows a new condition to its "yes"', () => {
    const result = insertStep(
      funnel('a', wait('a', 'b'), wait('b')),
      at('a'),
      newStep('condition', 'x'),
    );
    expect(draw(valid(result))).toBe('a > x(b > - | -)');
  });

  it('leads what follows a new wait for something to its "yes", and keeps its branches (ADR 0053)', () => {
    const chain = funnel('a', wait('a', 'b'), wait('b'));
    const result = valid(insertStep(chain, at('a'), newStep('until', 'x')));
    expect(draw(result)).toBe('a > x(b > - | -)');
    const set = updateStep(result, { ...newStep('until', 'x'), timeoutDays: 3 } as FunnelStep);
    expect(draw(valid(set))).toBe('a > x(b > - | -)');
    expect(draw(valid(moveStep(set, 'x', at(null))))).toBe('x(b > a > - | -)');
    expect(draw(valid(removeStep(set, 'x', 'yes')))).toBe('a > b > -');
  });

  it('starts every kind of step so that the draft can be saved', () => {
    const types = [
      'untag',
      'access',
      'coupon',
      'until',
      'page',
      'action',
      'date',
      'alert',
    ] as const;
    for (const type of [...types, 'notice', 'move'] as const) {
      valid(insertStep(EMPTY_FUNNEL, at(null), newStep(type, 'n')));
    }
  });

  it('puts a jump only at the end of a branch, as nothing follows it', () => {
    expect(canInsert(BRANCHED, at('a'), 'goto')).toBe(false);
    expect(canInsert(BRANCHED, at('b'), 'goto')).toBe(true);
    expect(canInsert(BRANCHED, at('a'), 'move')).toBe(false);
    expect(draw(valid(insertStep(BRANCHED, at('b'), newStep('move', 'm'))))).toBe(
      'a > c(b > m=>? | n->a)',
    );
    expect(insertStep(BRANCHED, at('a'), newStep('goto', 'x'))).toBe(BRANCHED);
  });

  it('refuses a step over the limit and a place that is not there', () => {
    let full = EMPTY_FUNNEL;
    for (let index = 0; index < FUNNEL_STEPS_MAX; index += 1) {
      full = insertStep(full, at(null), wait(`s${index}`));
    }
    expect(full.steps).toHaveLength(FUNNEL_STEPS_MAX);
    expect(canInsert(full, at(null), 'wait')).toBe(false);
    expect(canInsert(BRANCHED, at('gone'), 'wait')).toBe(false);
    expect(canInsert(BRANCHED, at('c', 'next'), 'wait')).toBe(false);
    expect(canInsert(BRANCHED, at('n'), 'wait')).toBe(false);
  });
});

describe('removing a step', () => {
  it('joins what was around it', () => {
    expect(
      draw(valid(removeStep(funnel('a', wait('a', 'b'), wait('b', 'c'), wait('c')), 'b'))),
    ).toBe('a > c > -');
    expect(draw(valid(removeStep(funnel('a', wait('a', 'b'), wait('b')), 'a')))).toBe('b > -');
  });

  it('keeps the chosen branch of a condition, or none', () => {
    expect(draw(valid(removeStep(BRANCHED, 'c', 'yes')))).toBe('a > b > -');
    expect(draw(valid(removeStep(BRANCHED, 'c', 'no')))).toBe('a > n->a');
    const none = valid(removeStep(BRANCHED, 'c'));
    expect(draw(none)).toBe('a > -');
    expect(none.steps).toHaveLength(1);
  });

  it('leaves a jump to a removed step without its target', () => {
    expect(draw(valid(removeStep(BRANCHED, 'a')))).toBe('c(b > - | n->?)');
  });
});

describe('moving a step', () => {
  it('moves one step and joins what was around it', () => {
    const chain = funnel('a', wait('a', 'b'), wait('b', 'c'), wait('c'));
    expect(draw(valid(moveStep(chain, 'a', at('c'))))).toBe('b > c > a > -');
    expect(draw(valid(moveStep(chain, 'c', at(null))))).toBe('c > a > b > -');
    expect(draw(valid(moveStep(BRANCHED, 'a', at('c', 'yes'))))).toBe('c(a > b > - | n->a)');
  });

  it('does nothing where the step already is', () => {
    expect(canMove(BRANCHED, 'b', at('b'))).toBe(false);
    expect(canMove(BRANCHED, 'b', at('c', 'yes'))).toBe(false);
    expect(moveStep(BRANCHED, 'b', at('b'))).toBe(BRANCHED);
  });

  it('moves a condition with both branches; what it lands before goes on at the end of "yes"', () => {
    expect(draw(valid(moveStep(BRANCHED, 'c', at(null))))).toBe('c(b > a > - | n->a)');
    expect(canMove(BRANCHED, 'c', at('b'))).toBe(false);
    expect(canMove(BRANCHED, 'c', at('c', 'no'))).toBe(false);
  });

  it('goes on at the end of "no" when "yes" ends with a jump, and nowhere when both do', () => {
    const jumps = funnel('a', wait('a', 'c'), condition('c', 'y', null), goto('y', 'a'));
    expect(draw(valid(moveStep(jumps, 'c', at(null))))).toBe('c(y->a | a > -)');
    const both = funnel(
      'a',
      wait('a', 'c'),
      condition('c', 'y', 'n'),
      goto('y', 'a'),
      goto('n', 'a'),
    );
    expect(canMove(both, 'c', at(null))).toBe(false);
  });

  it('moves a jump only to the end of a branch', () => {
    expect(canMove(BRANCHED, 'n', at('a'))).toBe(false);
    expect(draw(valid(moveStep(BRANCHED, 'n', at('b'))))).toBe('a > c(b > n->a | -)');
  });

  it('keeps a tree whatever is moved wherever it may go', () => {
    const steps = BRANCHED.steps.map(({ id }) => id);
    for (const id of steps) {
      for (const slot of slotsOf(BRANCHED)) {
        const moved = valid(moveStep(BRANCHED, id, slot));
        expect(moved.steps.map((step) => step.id).sort()).toEqual([...steps].sort());
        expect(moved !== BRANCHED).toBe(canMove(BRANCHED, id, slot));
      }
    }
  });
});

describe('the places for a step', () => {
  it('are before the first step and after every step but a jump', () => {
    expect(slotsOf(BRANCHED)).toEqual([at(null), at('a'), at('c', 'yes'), at('b'), at('c', 'no')]);
    expect(slotsOf(EMPTY_FUNNEL)).toEqual([at(null)]);
  });
});

describe('changing a step', () => {
  it('takes its settings, never its place', () => {
    const changed = valid(updateStep(BRANCHED, { ...wait('a', null), amount: 5 } as FunnelStep));
    expect(draw(changed)).toBe(draw(BRANCHED));
    expect(changed.steps[0]).toMatchObject({ amount: 5 });
    const rule = { kind: 'has-tag', tag: 'vip' } as const;
    expect(
      draw(valid(updateStep(BRANCHED, { ...condition('c', null, null), rule } as FunnelStep))),
    ).toBe(draw(BRANCHED));
    expect(draw(updateStep(BRANCHED, goto('n', 'b')))).toBe('a > c(b > - | n->b)');
  });
});

describe('templates', () => {
  it('are funnels the module accepts, with the choices left to the creator', () => {
    expect(templateDefinition('blank')).toEqual(EMPTY_FUNNEL);
    const definition = valid(templateDefinition('material-to-course'));
    expect(definition.steps.map(({ type }) => type)).toEqual([
      'action',
      'wait',
      'page',
      'condition',
      'action',
    ]);
    expect(
      FUNNEL_SCHEMA.safeParse({
        ...definition,
        entry: {
          kind: 'items',
          items: [{ kind: 'product', id: randomUUID() }],
          includeAdded: false,
        },
      }).success,
    ).toBe(true);
  });

  it('lead from a completed course to the next one with a coupon (ADR 0053)', () => {
    const { steps } = valid(templateDefinition('course-to-next'));
    expect(steps).toMatchObject([
      { type: 'until', rule: { kind: 'course-progress', courseId: null, percent: 100 }, no: null },
      { type: 'coupon', appliesTo: 'items', item: null },
      { type: 'action', action: null },
      { type: 'page', pageId: null, item: null, next: null },
    ]);
  });
});

describe('the template for whoever stopped coming (ADR 0054)', () => {
  it('reminds them, and tells the team when that did not help', () => {
    const { steps } = valid(templateDefinition('come-back'));
    expect(steps.map(({ type }) => type)).toEqual([
      'until',
      'notice',
      'wait',
      'condition',
      'alert',
    ]);
  });
});

describe('a typed tag', () => {
  it('is kept trimmed, or not at all when no mailing service takes it', () => {
    expect(tagOf(' lead ')).toBe('lead');
    for (const text of ['', '  ', 'klient,vip', 'a\u0000b', 'x'.repeat(101)]) {
      expect(tagOf(text)).toBeNull();
    }
  });
});

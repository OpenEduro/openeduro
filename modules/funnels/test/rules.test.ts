import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  EMPTY_FUNNEL,
  FUNNEL_SCHEMA,
  funnelProblems,
  waitUntil,
  type FunnelDefinition,
  type FunnelStep,
} from '../src/rules';

// ADR 0046: the funnel as a graph of steps, and what keeps it from being published.

const ebook = { kind: 'product' as const, id: randomUUID() };
const course = { kind: 'course' as const, id: randomUUID() };
const wait = (id: string, next: string | null, amount: number | null = 2): FunnelStep => ({
  id,
  type: 'wait',
  amount,
  unit: 'days',
  workdays: false,
  next,
});
const page = (id: string, next: string | null): FunnelStep => ({
  id,
  type: 'page',
  pageId: randomUUID(),
  timeoutDays: 7,
  next,
});
const goto = (id: string, target: string | null): FunnelStep => ({ id, type: 'goto', target });
const funnel = (steps: FunnelStep[], over: Partial<FunnelDefinition> = {}): FunnelDefinition => ({
  entry: { item: ebook, includeAdded: false },
  goal: course,
  start: steps[0]?.id ?? null,
  steps,
  ...over,
});
const codes = (definition: FunnelDefinition) =>
  funnelProblems(definition).map(({ stepId, code }) => [stepId, code]);

describe('a saved funnel', () => {
  it('may be unfinished, but its steps must form a tree with jumps', () => {
    expect(FUNNEL_SCHEMA.safeParse(EMPTY_FUNNEL).success).toBe(true);
    expect(FUNNEL_SCHEMA.safeParse(funnel([wait('a', null, null)])).success).toBe(true);
    expect(FUNNEL_SCHEMA.safeParse(funnel([wait('a', 'b'), goto('b', 'a')])).success).toBe(true);
    for (const broken of [
      // An unknown step, the same id twice, two ways into one step, a circle without a jump, a jump to nowhere.
      funnel([wait('a', 'x')]),
      funnel([wait('a', null), wait('a', null)]),
      funnel([wait('a', 'b'), wait('b', null), wait('c', 'b')]),
      funnel([wait('a', 'b'), wait('b', 'a')]),
      funnel([goto('a', 'x')]),
      funnel([wait('a', null)], { start: null }),
      funnel([wait('a', null), wait('b', null)]),
    ]) {
      expect(FUNNEL_SCHEMA.safeParse(broken).success).toBe(false);
    }
  });

  it('refuses values out of range', () => {
    for (const amount of [0, 1.5, 91]) {
      expect(FUNNEL_SCHEMA.safeParse(funnel([wait('a', null, amount)])).success).toBe(false);
    }
    const hours: FunnelStep = {
      ...wait('a', null, 2160),
      type: 'wait',
      unit: 'hours',
    } as FunnelStep;
    expect(FUNNEL_SCHEMA.safeParse(funnel([hours])).success).toBe(true);
    const steps = Array.from({ length: 101 }, (_, index) =>
      wait(`s${index}`, index < 100 ? `s${index + 1}` : null),
    );
    expect(FUNNEL_SCHEMA.safeParse(funnel(steps)).success).toBe(false);
  });
});

describe('funnelProblems', () => {
  it('names nothing in a finished funnel', () => {
    expect(codes(funnel([page('a', 'b'), wait('b', null)]))).toEqual([]);
  });

  it('points to every unfinished step', () => {
    expect(codes(EMPTY_FUNNEL)).toEqual([
      [null, 'entry-missing'],
      [null, 'no-steps'],
    ]);
    expect(
      codes(
        funnel([
          { id: 'p', type: 'page', pageId: null, timeoutDays: null, next: 'w' },
          wait('w', 'a', null),
          { id: 'a', type: 'action', action: null, next: 'c' },
          { id: 'c', type: 'condition', rule: null, yes: 'g', no: null },
          goto('g', null),
        ]),
      ),
    ).toEqual([
      ['p', 'page-missing'],
      ['p', 'timeout-missing'],
      ['w', 'wait-missing'],
      ['a', 'action-missing'],
      ['c', 'condition-missing'],
      ['g', 'target-missing'],
    ]);
  });

  it('refuses a goal that is the entry', () => {
    expect(codes(funnel([wait('a', null)], { goal: ebook }))).toEqual([[null, 'goal-is-entry']]);
  });

  it('refuses a circle without a wait, as a page may let a person through at once', () => {
    expect(codes(funnel([page('a', 'b'), goto('b', 'a')]))).toEqual([['b', 'endless-loop']]);
    expect(codes(funnel([goto('a', 'a')]))).toEqual([['a', 'endless-loop']]);
    expect(codes(funnel([page('a', 'b'), wait('b', 'c'), goto('c', 'a')]))).toEqual([]);
    // One branch waits, the other does not.
    const rule = { kind: 'marketing-consent' as const };
    expect(
      codes(
        funnel([
          { id: 'c', type: 'condition', rule, yes: 'w', no: 'g2' },
          wait('w', 'g1'),
          goto('g1', 'c'),
          goto('g2', 'c'),
        ]),
      ),
    ).toEqual([['g2', 'endless-loop']]);
  });
});

describe('waitUntil', () => {
  const at = (from: string, step: { amount: number; unit: 'hours' | 'days'; workdays: boolean }) =>
    waitUntil(new Date(from), step, 'Europe/Warsaw').toISOString();

  it('counts days by the platform’s clock, across a change of time', () => {
    // 28 March 2027 is the change to summer time in Warsaw: 10:00 stays 10:00.
    expect(at('2027-03-27T09:00:00.000Z', { amount: 2, unit: 'days', workdays: false })).toBe(
      '2027-03-29T08:00:00.000Z',
    );
    expect(at('2027-03-27T09:00:00.000Z', { amount: 48, unit: 'hours', workdays: false })).toBe(
      '2027-03-29T09:00:00.000Z',
    );
  });

  it('counts working days only, and moves hours that end on a weekend to Monday', () => {
    // 8 January 2027 is a Friday.
    expect(at('2027-01-08T09:00:00.000Z', { amount: 2, unit: 'days', workdays: true })).toBe(
      '2027-01-12T09:00:00.000Z',
    );
    expect(at('2027-01-09T09:00:00.000Z', { amount: 1, unit: 'days', workdays: true })).toBe(
      '2027-01-11T09:00:00.000Z',
    );
    expect(at('2027-01-08T09:00:00.000Z', { amount: 24, unit: 'hours', workdays: true })).toBe(
      '2027-01-11T09:00:00.000Z',
    );
    // Friday 23:30 UTC is already Saturday in Warsaw.
    expect(at('2027-01-08T22:30:00.000Z', { amount: 1, unit: 'hours', workdays: true })).toBe(
      '2027-01-10T23:30:00.000Z',
    );
  });
});

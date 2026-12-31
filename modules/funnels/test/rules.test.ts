import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  EMPTY_FUNNEL,
  FUNNEL_SCHEMA,
  dateUntil,
  entryKeys,
  funnelProblems,
  personalText,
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
  item: null,
  timeoutDays: 7,
  next,
});
const until = (id: string, yes: string | null, no: string | null): FunnelStep => ({
  id,
  type: 'until',
  rule: { kind: 'has-item', item: course },
  timeoutDays: 3,
  yes,
  no,
});
const access = (over: object = {}) =>
  ({
    id: 'a',
    type: 'access',
    item: course,
    forGood: false,
    days: 7,
    next: null,
    ...over,
  }) as FunnelStep;
const coupon = (over: object = {}) =>
  ({
    id: 'a',
    type: 'coupon',
    discount: 'percent',
    value: 20,
    currency: 'PLN',
    appliesTo: 'all',
    item: null,
    validFor: 48,
    unit: 'hours',
    next: null,
    ...over,
  }) as FunnelStep;
const goto = (id: string, target: string | null): FunnelStep => ({ id, type: 'goto', target });
const funnel = (steps: FunnelStep[], over: Partial<FunnelDefinition> = {}): FunnelDefinition => ({
  entry: { kind: 'items', items: [ebook], includeAdded: false },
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

describe('the steps of ADR 0053', () => {
  const accepts = (step: FunnelStep) => FUNNEL_SCHEMA.safeParse(funnel([step])).success;

  it('offer a page, or a course or product itself; funnels saved before go on', () => {
    const offer = { ...page('a', null), pageId: null, item: course } as FunnelStep;
    expect(accepts(offer)).toBe(true);
    expect(codes(funnel([offer]))).toEqual([]);
    expect(accepts({ ...page('a', null), item: course } as FunnelStep)).toBe(false);
    const { item, ...before } = page('a', null) as FunnelStep & { type: 'page' };
    expect(item).toBeNull();
    expect(FUNNEL_SCHEMA.parse(funnel([before as FunnelStep])).steps).toEqual([
      { ...before, item: null },
    ]);
  });

  it('give a course for good or for some days, a product for good only', () => {
    expect(accepts(access())).toBe(true);
    expect(accepts(access({ days: 91 }))).toBe(false);
    expect(accepts(access({ item: ebook }))).toBe(false);
    expect(codes(funnel([access({ item: ebook, forGood: true, days: null })]))).toEqual([]);
    expect(codes(funnel([access({ item: null, days: null })]))).toEqual([
      ['a', 'access-missing'],
      ['a', 'days-missing'],
    ]);
  });

  it('give a coupon that makes sense', () => {
    expect(accepts(coupon())).toBe(true);
    expect(accepts(coupon({ value: 101 }))).toBe(false);
    expect(accepts(coupon({ value: 5_000, discount: 'amount' }))).toBe(true);
    expect(accepts(coupon({ validFor: 91, unit: 'days' }))).toBe(false);
    expect(codes(funnel([coupon({ value: null, appliesTo: 'items', validFor: null })]))).toEqual([
      ['a', 'discount-missing'],
      ['a', 'coupon-item-missing'],
      ['a', 'validity-missing'],
    ]);
  });

  it('wait only for what the platform tells, with a limit', () => {
    expect(accepts(until('a', null, null))).toBe(true);
    const rule = { kind: 'marketing-consent' };
    expect(accepts({ ...until('a', null, null), rule } as unknown as FunnelStep)).toBe(false);
    expect(
      codes(funnel([{ ...until('a', null, null), rule: null, timeoutDays: null } as FunnelStep])),
    ).toEqual([
      ['a', 'condition-missing'],
      ['a', 'timeout-missing'],
    ]);
  });

  it('ask about a course or a lesson once all of it is chosen', () => {
    const courseId = course.id;
    const asked = (rule: object) =>
      codes(
        funnel([
          { id: 'c', type: 'condition', rule, yes: null, no: null } as unknown as FunnelStep,
        ]),
      );
    expect(asked({ kind: 'course-progress', courseId, percent: 50 })).toEqual([]);
    expect(asked({ kind: 'lesson-done', courseId, lessonId: randomUUID() })).toEqual([]);
    for (const unfinished of [
      { kind: 'course-progress', courseId: null, percent: 100 },
      { kind: 'course-progress', courseId, percent: null },
      { kind: 'lesson-done', courseId, lessonId: null },
    ]) {
      expect(asked(unfinished)).toEqual([['c', 'condition-missing']]);
    }
  });

  it('may come back to a wait by its "no", which takes time, never by its "yes"', () => {
    expect(codes(funnel([until('u', null, 'g'), goto('g', 'u')]))).toEqual([]);
    expect(codes(funnel([until('u', 'g', null), goto('g', 'u')]))).toEqual([['g', 'endless-loop']]);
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
          { id: 'p', type: 'page', pageId: null, item: null, timeoutDays: null, next: 'w' },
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

describe('the steps and entries of ADR 0054', () => {
  const step = (over: object) => ({ id: 'a', next: null, ...over }) as FunnelStep;
  const notice = (over: object = {}) =>
    step({ type: 'notice', title: 'T', text: 'x', link: null, button: '', email: true, ...over });
  const date = (over: object = {}) =>
    step({ type: 'date', mode: 'date', date: null, weekday: 1, time: '09:00', ...over });

  it('take up to ten different items to enter by', () => {
    const items = Array.from({ length: 11 }, () => ({ kind: 'course', id: randomUUID() }));
    const parse = (list: object[]) =>
      FUNNEL_SCHEMA.safeParse({
        ...EMPTY_FUNNEL,
        entry: { kind: 'items', items: list, includeAdded: false },
      }).success;
    expect(parse(items.slice(0, 10))).toBe(true);
    expect(parse(items)).toBe(false);
    expect(parse([ebook, ebook])).toBe(false);
  });

  it('name the events that open a funnel', () => {
    expect(entryKeys({ kind: 'items', items: [ebook, course], includeAdded: true })).toEqual([
      `product:${ebook.id}`,
      `course:${course.id}`,
    ]);
    expect(entryKeys({ kind: 'completed', courseId: course.id })).toEqual([
      `completed:${course.id}`,
    ]);
    expect(entryKeys({ kind: 'consent' })).toEqual(['consent']);
    expect(entryKeys({ kind: 'moved' })).toEqual([]);
  });

  it('are unfinished until the creator filled them in', () => {
    const problem = (...steps: FunnelStep[]) => codes(funnel(steps)).map(([, code]) => code);
    const rule = (value: object) =>
      step({ type: 'condition', rule: value, yes: null, no: null }) as FunnelStep;
    expect(problem(date())).toEqual(['date-missing']);
    expect(problem(date({ mode: 'weekday' }))).toEqual([]);
    expect(problem(step({ type: 'alert', text: ' ' }))).toEqual(['alert-missing']);
    expect(problem(notice({ text: '' }))).toEqual(['notice-missing']);
    expect(problem(notice({ link: course }))).toEqual(['button-missing']);
    expect(problem(notice({ link: course, button: 'Zobacz' }))).toEqual([]);
    expect(problem({ id: 'a', type: 'move', funnelId: null })).toEqual(['funnel-missing']);
    expect(problem(rule({ kind: 'spent', amount: null, currency: 'PLN' }))).toEqual([
      'condition-missing',
    ]);
    expect(problem(rule({ kind: 'inactive', days: null }))).toEqual(['condition-missing']);
    expect(codes(funnel([wait('a', null)], { entry: { kind: 'moved' } }))).toEqual([]);
    expect(
      codes(funnel([wait('a', null)], { entry: { kind: 'completed', courseId: null } })),
    ).toEqual([[null, 'entry-missing']]);
  });

  it('let a circle through a day of the week, not through a date that may have passed', () => {
    const circle = (over: object) =>
      codes(funnel([date({ ...over, next: 'g' }), goto('g', 'a')])).map(([, code]) => code);
    expect(circle({ mode: 'weekday' })).toEqual([]);
    expect(circle({ date: '2027-01-01' })).toEqual(['endless-loop']);
  });

  it('find the next day of the week by the platform’s clock, also when it changes', () => {
    const monday = { mode: 'weekday' as const, date: null, weekday: 1, time: '09:00' };
    const next = (from: string, over = {}) =>
      dateUntil(new Date(from), { ...monday, ...over }, 'Europe/Warsaw').toISOString();
    expect(next('2027-01-05T10:00:00Z')).toBe('2027-01-11T08:00:00.000Z');
    expect(next('2027-01-11T07:59:00Z')).toBe('2027-01-11T08:00:00.000Z');
    expect(next('2027-01-11T08:00:00Z')).toBe('2027-01-18T08:00:00.000Z');
    expect(next('2027-03-26T10:00:00Z')).toBe('2027-03-29T07:00:00.000Z');
    // Sunday late in the evening in Warsaw is still Sunday in UTC; past midnight it is not.
    expect(next('2027-01-10T23:30:00Z', { time: '00:15' })).toBe('2027-01-17T23:15:00.000Z');
    expect(next('2027-01-10T12:00:00Z', { weekday: 7 })).toBe('2027-01-17T08:00:00.000Z');
  });

  it('put the first name into the creator’s text', () => {
    expect(personalText('Cześć {imię}, {IMIĘ}!', ' Anna Nowak ')).toBe('Cześć Anna, Anna!');
    expect(personalText('Hi {name}!', '$& x')).toBe('Hi $&!');
    expect(personalText('Cześć {imię}!', ' ')).toBe('Cześć!');
  });
});

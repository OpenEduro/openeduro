import { z } from 'zod';

// The funnel as a graph of steps (ADR 0046), without the database: also for the editor's forms.

export const FUNNEL_NAME_MAX_LENGTH = 120;
export const FUNNEL_STEPS_MAX = 100;
export const STEP_ID_MAX_LENGTH = 40;
export const WAIT_DAYS_MAX = 90;
export const WAIT_HOURS_MAX = WAIT_DAYS_MAX * 24;
export const TAG_MAX_LENGTH = 100;
/** The newest published versions kept, next to those people are still in. */
export const FUNNEL_VERSIONS_KEPT = 20;
/** After this many steps a person is let go: only a funnel that loops gets there. */
export const RUN_STEPS_MAX = 200;
/** How long a person waits for the mailing service to tell their tags; after that they have none. */
export const TAG_ANSWER_HOURS = 24;

/** Text PostgreSQL can keep: it refuses a NUL. */
export const withoutNul = (text: string): boolean => !text.includes('\u0000');

/** A course or product, by id: the module never looks into others. */
const ITEM_SCHEMA = z.object({ kind: z.enum(['course', 'product']), id: z.uuid() });
export type FunnelItem = z.infer<typeof ITEM_SCHEMA>;
export const sameItem = (a: FunnelItem | null, b: FunnelItem | null): boolean =>
  a !== null && b !== null && a.kind === b.kind && a.id === b.id;

const stepId = z
  .string()
  .max(STEP_ID_MAX_LENGTH)
  .regex(/^[A-Za-z0-9_-]+$/);
/** The step after; null is the end of the funnel. */
const next = stepId.nullable();
const waitDays = z.int().min(1).max(WAIT_DAYS_MAX);

const TAG_SCHEMA = z
  .string()
  .trim()
  .min(1)
  .max(TAG_MAX_LENGTH)
  // What every mailing service takes (ADR 0049); a NUL is a control character too.
  .regex(/^[^,\p{Cc}]+$/u);
/** The tag as a funnel keeps it, or null when it cannot. */
export const tagOf = (text: string): string | null => TAG_SCHEMA.safeParse(text).data ?? null;

const RULE_SCHEMA = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('has-item'), item: ITEM_SCHEMA }),
  z.object({ kind: z.literal('marketing-consent') }),
  /** At the creator's mailing service, e.g. one it gives to whoever clicked a link. */
  z.object({ kind: z.literal('has-tag'), tag: TAG_SCHEMA }),
]);
export type FunnelRule = z.infer<typeof RULE_SCHEMA>;

/** What is null is not filled in yet: a draft may hold it, publishing refuses it. */
const STEP_SCHEMA = z.discriminatedUnion('type', [
  /** Waits until the person has what the page gives or sells, up to `timeoutDays`. */
  z.object({
    id: stepId,
    type: z.literal('page'),
    pageId: z.uuid().nullable(),
    timeoutDays: waitDays.nullable(),
    next,
  }),
  z.object({
    id: stepId,
    type: z.literal('action'),
    action: z
      .object({
        kind: z.literal('add-tag'),
        tag: TAG_SCHEMA,
      })
      .nullable(),
    next,
  }),
  z
    .object({
      id: stepId,
      type: z.literal('wait'),
      amount: z.int().min(1).max(WAIT_HOURS_MAX).nullable(),
      unit: z.enum(['hours', 'days']),
      /** Monday to Friday only, by the platform's clock. */
      workdays: z.boolean(),
      next,
    })
    .refine(({ unit, amount }) => unit === 'hours' || (amount ?? 0) <= WAIT_DAYS_MAX, {
      path: ['amount'],
    }),
  z.object({
    id: stepId,
    type: z.literal('condition'),
    rule: RULE_SCHEMA.nullable(),
    yes: next,
    no: next,
  }),
  z.object({ id: stepId, type: z.literal('goto'), target: next }),
]);
export type FunnelStep = z.infer<typeof STEP_SCHEMA>;

/** The steps below a step on the canvas; a jump has none. */
export function stepsBelow(step: FunnelStep): string[] {
  if (step.type === 'goto') return [];
  const below = step.type === 'condition' ? [step.yes, step.no] : [step.next];
  return below.filter((id) => id !== null);
}

/**
 * The steps form a tree from `start`, as the canvas draws them: one way into each step, none left aside. Only a jump
 * (`goto`) leads to a step placed elsewhere.
 */
function isTree({ start, steps }: { start: string | null; steps: FunnelStep[] }): boolean {
  const byId = new Map(steps.map((step) => [step.id, step]));
  if (byId.size !== steps.length) return false;
  if (steps.some((step) => step.type === 'goto' && step.target && !byId.has(step.target))) {
    return false;
  }
  const seen = new Set<string>();
  const waiting = start ? [start] : [];
  for (let id = waiting.pop(); id !== undefined; id = waiting.pop()) {
    const step = byId.get(id);
    if (!step || seen.has(id)) return false;
    seen.add(id);
    waiting.push(...stepsBelow(step));
  }
  return seen.size === steps.length;
}

export const FUNNEL_SCHEMA = z
  .object({
    /** Who enters: people who get this item; those the creator added or imported only with `includeAdded`. */
    entry: z.object({ item: ITEM_SCHEMA.nullable(), includeAdded: z.boolean() }),
    /** Whoever has it leaves the funnel at once. */
    goal: ITEM_SCHEMA.nullable(),
    start: next,
    steps: z.array(STEP_SCHEMA).max(FUNNEL_STEPS_MAX),
  })
  .refine(isTree, { path: ['steps'] });
export type FunnelDefinition = z.infer<typeof FUNNEL_SCHEMA>;

export const EMPTY_FUNNEL: FunnelDefinition = {
  entry: { item: null, includeAdded: false },
  goal: null,
  start: null,
  steps: [],
};

/** Why a funnel cannot be published; the editor shows its own text for each code at the step. */
export type FunnelProblemCode =
  | 'entry-missing'
  | 'no-steps'
  | 'goal-is-entry'
  | 'page-missing'
  | 'timeout-missing'
  | 'action-missing'
  | 'wait-missing'
  | 'condition-missing'
  | 'target-missing'
  | 'endless-loop'
  // Found by asking the other modules (`publishFunnel`):
  | 'entry-gone'
  | 'goal-gone'
  | 'page-unavailable'
  | 'item-gone'
  | 'mailing-missing';
export interface FunnelProblem {
  /** Null for the funnel itself. */
  stepId: string | null;
  code: FunnelProblemCode;
}

/** Whether the jump comes back to itself without a wait on the way; only a wait surely takes time. */
function loopsAtOnce(jump: FunnelStep, byId: ReadonlyMap<string, FunnelStep>): boolean {
  const seen = new Set<string>();
  const waiting = jump.type === 'goto' && jump.target ? [jump.target] : [];
  for (let id = waiting.pop(); id !== undefined; id = waiting.pop()) {
    if (id === jump.id) return true;
    const step = byId.get(id);
    if (!step || step.type === 'wait' || seen.has(id)) continue;
    seen.add(id);
    waiting.push(...(step.type === 'goto' ? (step.target ? [step.target] : []) : stepsBelow(step)));
  }
  return false;
}

function stepProblems(
  step: FunnelStep,
  byId: ReadonlyMap<string, FunnelStep>,
): FunnelProblemCode[] {
  switch (step.type) {
    case 'page':
      return [
        ...(step.pageId ? [] : (['page-missing'] as const)),
        ...(step.timeoutDays ? [] : (['timeout-missing'] as const)),
      ];
    case 'action':
      return step.action ? [] : ['action-missing'];
    case 'wait':
      return step.amount ? [] : ['wait-missing'];
    case 'condition':
      return step.rule ? [] : ['condition-missing'];
    case 'goto':
      if (!step.target) return ['target-missing'];
      return loopsAtOnce(step, byId) ? ['endless-loop'] : [];
  }
}

/** What is unfinished in the funnel itself, in the order of its steps. */
export function funnelProblems({ entry, goal, steps }: FunnelDefinition): FunnelProblem[] {
  const byId = new Map(steps.map((step) => [step.id, step]));
  const own: FunnelProblemCode[] = [
    ...(entry.item ? [] : (['entry-missing'] as const)),
    ...(sameItem(entry.item, goal) ? (['goal-is-entry'] as const) : []),
    ...(steps.length > 0 ? [] : (['no-steps'] as const)),
  ];
  return [
    ...own.map((code) => ({ stepId: null, code })),
    ...steps.flatMap((step) => stepProblems(step, byId).map((code) => ({ stepId: step.id, code }))),
  ];
}

// ---- Time ------------------------------------------------------------------------------------------------------

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** The time on the wall clock of `timeZone`, as if it were UTC, so days can be added to it. */
function wallClock(at: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(at);
  const part = (type: string) => Number(parts.find((each) => each.type === type)?.value);
  return Date.UTC(
    part('year'),
    part('month') - 1,
    part('day'),
    part('hour'),
    part('minute'),
    part('second'),
  );
}

/** The moment a wall clock of `timeZone` shows `wall`; the second pass settles a change of time in between. */
function momentOf(wall: number, timeZone: string): Date {
  const offsetAt = (moment: number) => wallClock(new Date(moment), timeZone) - moment;
  const guess = wall - offsetAt(wall);
  return new Date(wall - offsetAt(guess));
}

const isWeekend = (wall: number) => [0, 6].includes(new Date(wall).getUTCDay());

/**
 * When a wait that starts at `from` is over. Days end at the same hour of the platform's clock. With `workdays`, only
 * Monday to Friday count as days, and hours that end on a weekend go on to the same hour of Monday. Public holidays are
 * ordinary days.
 */
export function waitUntil(
  from: Date,
  { amount, unit, workdays }: { amount: number; unit: 'hours' | 'days'; workdays: boolean },
  timeZone: string,
): Date {
  if (unit === 'hours') {
    const end = new Date(from.getTime() + amount * HOUR_MS);
    let wall = wallClock(end, timeZone);
    if (!workdays || !isWeekend(wall)) return end;
    while (isWeekend(wall)) wall += DAY_MS;
    return momentOf(wall, timeZone);
  }
  let wall = wallClock(from, timeZone);
  for (let left = amount; left > 0;) {
    wall += DAY_MS;
    if (!workdays || !isWeekend(wall)) left -= 1;
  }
  return momentOf(wall, timeZone);
}

// ---- Names -----------------------------------------------------------------------------------------------------

/**
 * - `draft`: never published;
 * - `active`: people enter the published version;
 * - `changed`: active, and the draft was saved since;
 * - `paused`: nobody enters or moves on.
 */
export type FunnelStatus = 'draft' | 'active' | 'changed' | 'paused';

/**
 * - `active`: in the funnel;
 * - `done`: went through to the end;
 * - `goal`: left with the funnel's goal;
 * - `stopped`: let go after `RUN_STEPS_MAX` steps.
 */
export type FunnelRunStatus = 'active' | 'done' | 'goal' | 'stopped';

/** Text compared by search: lowercase, without diacritics (`ł` has no decomposition), cut to a name's length. */
export function searchKey(text: string): string {
  return text
    .toLowerCase()
    .replaceAll('ł', 'l')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .slice(0, FUNNEL_NAME_MAX_LENGTH);
}

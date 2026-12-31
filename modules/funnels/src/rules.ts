import { z } from 'zod';

// The funnel as a graph of steps (ADR 0046), without the database: also for the editor's forms.

export const FUNNEL_NAME_MAX_LENGTH = 120;
export const FUNNEL_STEPS_MAX = 100;
export const STEP_ID_MAX_LENGTH = 40;
export const WAIT_DAYS_MAX = 90;
export const WAIT_HOURS_MAX = WAIT_DAYS_MAX * 24;
export const TAG_MAX_LENGTH = 100;
export const ENTRY_ITEMS_MAX = 10;
/** How far ahead a funnel can wait for a date. */
export const DATE_DAYS_MAX = 366;
export const INACTIVE_DAYS_MAX = 60;
export const NOTICE_TITLE_MAX_LENGTH = 120;
export const NOTICE_TEXT_MAX_LENGTH = 1000;
export const NOTICE_BUTTON_MAX_LENGTH = 40;
export const ALERT_TEXT_MAX_LENGTH = 500;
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

export const COUPON_CURRENCIES = ['PLN', 'EUR'] as const;
export const COUPON_SCOPES = ['all', 'courses', 'products', 'items'] as const;
/** The integer column's ceiling, in minor units (as the coupons' own). */
export const COUPON_AMOUNT_MAX = 2_147_483_647;

const HAS_ITEM_RULE = z.object({ kind: z.literal('has-item'), item: ITEM_SCHEMA });
/** What of a course the person learned (ADR 0053); what is null is not filled in yet, as in a step. */
const LEARNING_RULES = [
  /** At least this part of the course's lessons is completed; 100 is the whole course. */
  z.object({
    kind: z.literal('course-progress'),
    courseId: z.uuid().nullable(),
    percent: z.int().min(1).max(100).nullable(),
  }),
  z.object({
    kind: z.literal('lesson-done'),
    courseId: z.uuid().nullable(),
    lessonId: z.uuid().nullable(),
  }),
] as const;
/** The person did not open the student area for so many days (ADR 0054). */
const INACTIVE_RULE = z.object({
  kind: z.literal('inactive'),
  days: z.int().min(1).max(INACTIVE_DAYS_MAX).nullable(),
});
const RULE_SCHEMA = z.discriminatedUnion('kind', [
  HAS_ITEM_RULE,
  ...LEARNING_RULES,
  INACTIVE_RULE,
  /** What they paid for all they bought, less refunds, in one currency; in minor units (ADR 0054). */
  z.object({
    kind: z.literal('spent'),
    amount: z.int().min(1).max(COUPON_AMOUNT_MAX).nullable(),
    currency: z.enum(COUPON_CURRENCIES),
  }),
  z.object({ kind: z.literal('marketing-consent') }),
  /** At the creator's mailing service, e.g. one it gives to whoever clicked a link. */
  z.object({ kind: z.literal('has-tag'), tag: TAG_SCHEMA }),
]);
export type FunnelRule = z.infer<typeof RULE_SCHEMA>;
/** What a person can be waited for: the platform tells the funnels at once, or the day it will hold is known. */
const AWAITED_SCHEMA = z.discriminatedUnion('kind', [
  HAS_ITEM_RULE,
  ...LEARNING_RULES,
  INACTIVE_RULE,
]);
export type AwaitedRule = z.infer<typeof AWAITED_SCHEMA>;

/** Text the creator wrote for people; empty is not filled in yet. */
const written = (max: number) => z.string().max(max).refine(withoutNul);
const NOTICE_LINK_SCHEMA = z.object({ kind: z.enum(['course', 'product', 'page']), id: z.uuid() });
/** Where a notice's button leads. */
export type NoticeLink = z.infer<typeof NOTICE_LINK_SCHEMA>;

/** What is null is not filled in yet: a draft may hold it, publishing refuses it. */
const STEP_SCHEMA = z.discriminatedUnion('type', [
  /**
   * An offer: waits until the person has what the page gives or sells, or the course or product itself (`item`), up to
   * `timeoutDays`.
   */
  z
    .object({
      id: stepId,
      type: z.literal('page'),
      pageId: z.uuid().nullable(),
      /** Instead of a page (ADR 0053); funnels saved before have none. */
      item: ITEM_SCHEMA.nullable().default(null),
      timeoutDays: waitDays.nullable(),
      next,
    })
    .refine(({ pageId, item }) => !pageId || !item, { path: ['item'] }),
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
  /** Takes a tag off at the mailing service (ADR 0053). */
  z.object({ id: stepId, type: z.literal('untag'), tag: TAG_SCHEMA.nullable(), next }),
  /** Gives a course or product; whoever has access keeps theirs. Only a course can open for some days. */
  z
    .object({
      id: stepId,
      type: z.literal('access'),
      item: ITEM_SCHEMA.nullable(),
      forGood: z.boolean(),
      days: waitDays.nullable(),
      next,
    })
    .refine(({ item, forGood }) => forGood || item?.kind !== 'product', { path: ['forGood'] }),
  /** Gives the person a code of their own, to be used once. */
  z
    .object({
      id: stepId,
      type: z.literal('coupon'),
      discount: z.enum(['percent', 'amount']),
      /** Whole percent, or an amount in minor units. */
      value: z.int().min(1).max(COUPON_AMOUNT_MAX).nullable(),
      currency: z.enum(COUPON_CURRENCIES),
      appliesTo: z.enum(COUPON_SCOPES),
      /** With `appliesTo` `items`. */
      item: ITEM_SCHEMA.nullable(),
      validFor: z.int().min(1).max(WAIT_HOURS_MAX).nullable(),
      unit: z.enum(['hours', 'days']),
      next,
    })
    .refine(({ discount, value }) => discount === 'amount' || (value ?? 1) <= 100, {
      path: ['value'],
    })
    .refine(({ unit, validFor }) => unit === 'hours' || (validFor ?? 0) <= WAIT_DAYS_MAX, {
      path: ['validFor'],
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
  /** Waits until the rule holds: "yes" at once then, "no" after `timeoutDays` without it. */
  z.object({
    id: stepId,
    type: z.literal('until'),
    rule: AWAITED_SCHEMA.nullable(),
    timeoutDays: waitDays.nullable(),
    yes: next,
    no: next,
  }),
  /** Waits for a moment of the platform's clock (ADR 0054): a date, or the nearest such day of the week. */
  z.object({
    id: stepId,
    type: z.literal('date'),
    mode: z.enum(['date', 'weekday']),
    date: z.iso.date().nullable(),
    /** 1 is Monday, 7 is Sunday. */
    weekday: z.int().min(1).max(7),
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    next,
  }),
  /** Emails the owner and the administrators about the person (ADR 0054). */
  z.object({
    id: stepId,
    type: z.literal('alert'),
    text: written(ALERT_TEXT_MAX_LENGTH),
    next,
  }),
  /** Tells the person something: in the student area, and by email if they agreed to marketing (ADR 0054). */
  z.object({
    id: stepId,
    type: z.literal('notice'),
    title: written(NOTICE_TITLE_MAX_LENGTH),
    text: written(NOTICE_TEXT_MAX_LENGTH),
    link: NOTICE_LINK_SCHEMA.nullable(),
    /** The button's own words, with `link`. */
    button: written(NOTICE_BUTTON_MAX_LENGTH),
    email: z.boolean(),
    next,
  }),
  z.object({ id: stepId, type: z.literal('goto'), target: next }),
  /** Ends this funnel and starts another (ADR 0054). */
  z.object({ id: stepId, type: z.literal('move'), funnelId: z.uuid().nullable() }),
]);
export type FunnelStep = z.infer<typeof STEP_SCHEMA>;
export type StepOf<T extends FunnelStep['type']> = Extract<FunnelStep, { type: T }>;

/** Whether the step splits the way into "yes" and "no". */
export const isFork = (step: FunnelStep): step is StepOf<'condition' | 'until'> =>
  step.type === 'condition' || step.type === 'until';

/** Whether nothing can follow the step: the person goes on elsewhere. */
export const isEnd = (step: FunnelStep): step is StepOf<'goto' | 'move'> =>
  step.type === 'goto' || step.type === 'move';

/** The steps below a step on the canvas; a jump has none. */
export function stepsBelow(step: FunnelStep): string[] {
  if (isEnd(step)) return [];
  const below = isFork(step) ? [step.yes, step.no] : [step.next];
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

/** Who enters (ADR 0054); another funnel can move people into any. */
const ENTRY_SCHEMA = z.discriminatedUnion('kind', [
  /** People who get one of the items; those the creator added or imported only with `includeAdded`. */
  z.object({
    kind: z.literal('items'),
    items: z
      .array(ITEM_SCHEMA)
      .max(ENTRY_ITEMS_MAX)
      .refine((items) => new Set(items.map(({ id }) => id)).size === items.length),
    includeAdded: z.boolean(),
  }),
  z.object({ kind: z.literal('completed'), courseId: z.uuid().nullable() }),
  /** People who give the marketing consent. */
  z.object({ kind: z.literal('consent') }),
  /** Nobody else than those another funnel moves here. */
  z.object({ kind: z.literal('moved') }),
]);
export type FunnelEntry = z.infer<typeof ENTRY_SCHEMA>;

/** What happened to a person that opens funnels. */
export type EntryEvent =
  | { kind: 'item'; item: FunnelItem }
  | { kind: 'completed'; courseId: string }
  | { kind: 'consent' };

/** An event as a published funnel keeps it, to be found by. */
export function entryKey(event: EntryEvent): string {
  if (event.kind === 'item') return `${event.item.kind}:${event.item.id}`;
  return event.kind === 'completed' ? `completed:${event.courseId}` : 'consent';
}

/** The events that open a funnel with this entry. */
export function entryKeys(entry: FunnelEntry): string[] {
  switch (entry.kind) {
    case 'items':
      return entry.items.map((item) => entryKey({ kind: 'item', item }));
    case 'completed':
      return entry.courseId ? [entryKey({ kind: 'completed', courseId: entry.courseId })] : [];
    case 'consent':
      return [entryKey({ kind: 'consent' })];
    case 'moved':
      return [];
  }
}

export const FUNNEL_SCHEMA = z
  .object({
    entry: ENTRY_SCHEMA,
    /** Whoever has it leaves the funnel at once. */
    goal: ITEM_SCHEMA.nullable(),
    start: next,
    steps: z.array(STEP_SCHEMA).max(FUNNEL_STEPS_MAX),
  })
  .refine(isTree, { path: ['steps'] });
export type FunnelDefinition = z.infer<typeof FUNNEL_SCHEMA>;

export const EMPTY_FUNNEL: FunnelDefinition = {
  entry: { kind: 'items', items: [], includeAdded: false },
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
  | 'access-missing'
  | 'days-missing'
  | 'discount-missing'
  | 'coupon-item-missing'
  | 'validity-missing'
  | 'target-missing'
  | 'date-missing'
  | 'alert-missing'
  | 'notice-missing'
  | 'button-missing'
  | 'funnel-missing'
  | 'endless-loop'
  // Found by asking the other modules (`publishFunnel`):
  | 'entry-gone'
  | 'goal-gone'
  | 'page-unavailable'
  | 'item-gone'
  | 'lesson-gone'
  | 'funnel-gone'
  | 'funnel-draft'
  | 'date-too-far'
  | 'mailing-missing';
export interface FunnelProblem {
  /** Null for the funnel itself. */
  stepId: string | null;
  code: FunnelProblemCode;
}

/** Where a person can go on from the step in the same moment: someone let go by a wait's time is not one of them. */
function nextAtOnce(step: FunnelStep): string[] {
  if (step.type === 'wait') return [];
  // The next Monday always takes time; a date passed long ago takes none.
  if (step.type === 'date' && step.mode === 'weekday') return [];
  if (step.type === 'goto') return step.target ? [step.target] : [];
  if (step.type === 'until') return step.yes ? [step.yes] : [];
  return stepsBelow(step);
}

/** Whether the jump comes back to itself without a wait on the way. */
function loopsAtOnce(jump: FunnelStep, byId: ReadonlyMap<string, FunnelStep>): boolean {
  const seen = new Set<string>();
  const waiting = nextAtOnce(jump);
  for (let id = waiting.pop(); id !== undefined; id = waiting.pop()) {
    if (id === jump.id) return true;
    const step = byId.get(id);
    if (!step || seen.has(id)) continue;
    seen.add(id);
    waiting.push(...nextAtOnce(step));
  }
  return false;
}

/** Whether the rule names all it asks for. */
function isWhole(rule: FunnelRule | null): boolean {
  if (rule?.kind === 'course-progress') return Boolean(rule.courseId && rule.percent);
  if (rule?.kind === 'lesson-done') return Boolean(rule.courseId && rule.lessonId);
  if (rule?.kind === 'inactive') return rule.days !== null;
  if (rule?.kind === 'spent') return rule.amount !== null;
  return rule !== null;
}

function stepProblems(
  step: FunnelStep,
  byId: ReadonlyMap<string, FunnelStep>,
): FunnelProblemCode[] {
  switch (step.type) {
    case 'page':
      return [
        ...(step.pageId || step.item ? [] : (['page-missing'] as const)),
        ...(step.timeoutDays ? [] : (['timeout-missing'] as const)),
      ];
    case 'action':
      return step.action ? [] : ['action-missing'];
    case 'untag':
      return step.tag ? [] : ['action-missing'];
    case 'access':
      return [
        ...(step.item ? [] : (['access-missing'] as const)),
        ...(step.forGood || step.days ? [] : (['days-missing'] as const)),
      ];
    case 'coupon':
      return [
        ...(step.value ? [] : (['discount-missing'] as const)),
        ...(step.appliesTo !== 'items' || step.item ? [] : (['coupon-item-missing'] as const)),
        ...(step.validFor ? [] : (['validity-missing'] as const)),
      ];
    case 'wait':
      return step.amount ? [] : ['wait-missing'];
    case 'condition':
      return isWhole(step.rule) ? [] : ['condition-missing'];
    case 'until':
      return [
        ...(isWhole(step.rule) ? [] : (['condition-missing'] as const)),
        ...(step.timeoutDays ? [] : (['timeout-missing'] as const)),
      ];
    case 'date':
      return step.mode === 'weekday' || step.date ? [] : ['date-missing'];
    case 'alert':
      return step.text.trim() ? [] : ['alert-missing'];
    case 'notice':
      return [
        ...(step.title.trim() && step.text.trim() ? [] : (['notice-missing'] as const)),
        ...(!step.link || step.button.trim() ? [] : (['button-missing'] as const)),
      ];
    case 'move':
      return step.funnelId ? [] : ['funnel-missing'];
    case 'goto':
      if (!step.target) return ['target-missing'];
      return loopsAtOnce(step, byId) ? ['endless-loop'] : [];
  }
}

/** What is unfinished in the funnel itself, in the order of its steps. */
export function funnelProblems({ entry, goal, steps }: FunnelDefinition): FunnelProblem[] {
  const byId = new Map(steps.map((step) => [step.id, step]));
  const own: FunnelProblemCode[] = [
    ...(entry.kind === 'moved' || entryKeys(entry).length > 0 ? [] : (['entry-missing'] as const)),
    ...(entry.kind === 'items' && entry.items.some((item) => sameItem(item, goal))
      ? (['goal-is-entry'] as const)
      : []),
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

/**
 * When a step that waits for a date lets go, by the platform's clock. A date may have passed; a day of the week is
 * always the next one after `from`, a week later when it is this very moment.
 */
export function dateUntil(
  from: Date,
  { mode, date, weekday, time }: Pick<StepOf<'date'>, 'mode' | 'date' | 'weekday' | 'time'>,
  timeZone: string,
): Date {
  if (mode === 'date') return date ? momentOf(Date.parse(`${date}T${time}:00Z`), timeZone) : from;
  const today = wallClock(from, timeZone);
  const [hour = 0, minute = 0] = time.split(':').map(Number);
  const days = (weekday - new Date(today).getUTCDay() + 7) % 7;
  const wall = today - (today % DAY_MS) + days * DAY_MS + hour * HOUR_MS + minute * 60_000;
  const moment = momentOf(wall, timeZone);
  return moment > from ? moment : momentOf(wall + 7 * DAY_MS, timeZone);
}

/** Whether the date is further away than a funnel waits. */
export const isDateTooFar = (date: string, now: Date): boolean =>
  Date.parse(`${date}T00:00:00Z`) > now.getTime() + DATE_DAYS_MAX * DAY_MS;

// ---- Text ------------------------------------------------------------------------------------------------------

/** What the creator writes where the person's first name goes, in either language of the panel. */
const NAME_TOKEN = /\{(?:imię|imie|name)\}/giu;

/** The creator's text for one person. Without a name the token goes, with the space before it. */
export function personalText(text: string, name: string): string {
  const first = name.trim().split(/\s+/)[0] ?? '';
  return first
    ? text.replace(NAME_TOKEN, () => first)
    : text.replace(new RegExp(`[ \\t]*${NAME_TOKEN.source}`, NAME_TOKEN.flags), '').trim();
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

import {
  EMPTY_FUNNEL,
  FUNNEL_STEPS_MAX,
  WAIT_DAYS_MAX,
  isEnd,
  isFork,
  stepsBelow,
  type FunnelDefinition,
  type FunnelStep,
  type StepOf,
} from './rules';

// What the canvas editor does to a funnel (ADR 0050), without the database. A change that is not possible returns the
// same definition; any other returns a new one whose steps form a tree, in the order the canvas draws them.

export type StepType = FunnelStep['type'];
export type Branch = 'next' | 'yes' | 'no';
/** A place for a step: after a step, on one of its branches; `after: null` is before the first step. */
export interface Slot {
  after: string | null;
  branch: Branch;
}

export const START_SLOT: Slot = { after: null, branch: 'next' };
export const sameSlot = (a: Slot, b: Slot): boolean => a.after === b.after && a.branch === b.branch;

const byIdOf = ({ steps }: FunnelDefinition) => new Map(steps.map((step) => [step.id, step]));

const branchesOf = (step: FunnelStep): Branch[] =>
  isEnd(step) ? [] : isFork(step) ? ['yes', 'no'] : ['next'];

/** The step on a branch: null at the funnel's end, undefined where the step has no such branch. */
function below(step: FunnelStep, branch: Branch): string | null | undefined {
  if (isEnd(step)) return undefined;
  if (isFork(step)) return branch === 'next' ? undefined : step[branch];
  return branch === 'next' ? step.next : undefined;
}

/** The step in a slot, null when the funnel ends there, undefined when there is no such slot. */
export function stepIn(definition: FunnelDefinition, { after, branch }: Slot) {
  if (after === null) return branch === 'next' ? definition.start : undefined;
  const step = byIdOf(definition).get(after);
  return step && below(step, branch);
}

function link(definition: FunnelDefinition, { after, branch }: Slot, id: string | null) {
  if (after === null) return { ...definition, start: id };
  return {
    ...definition,
    steps: definition.steps.map((step) =>
      step.id === after ? ({ ...step, [branch]: id } as FunnelStep) : step,
    ),
  };
}

/** A step and all below it, as the canvas draws them; "yes" before "no". */
export function branchFrom(definition: FunnelDefinition, id: string | null): FunnelStep[] {
  const byId = byIdOf(definition);
  const found: FunnelStep[] = [];
  const waiting = id === null ? [] : [id];
  for (let next = waiting.pop(); next !== undefined; next = waiting.pop()) {
    const step = byId.get(next);
    if (!step) continue;
    found.push(step);
    waiting.push(...stepsBelow(step).reverse());
  }
  return found;
}

/** Drops what no longer hangs on the tree, orders the rest, and empties jumps to dropped steps. */
function tidy(definition: FunnelDefinition): FunnelDefinition {
  const steps = branchFrom(definition, definition.start);
  const kept = new Set(steps.map(({ id }) => id));
  return {
    ...definition,
    steps: steps.map((step) =>
      step.type === 'goto' && step.target && !kept.has(step.target)
        ? { ...step, target: null }
        : step,
    ),
  };
}

/** Every place a step can be put, in the order the canvas draws them. */
export function slotsOf(definition: FunnelDefinition): Slot[] {
  const byId = byIdOf(definition);
  const slots: Slot[] = [];
  const waiting: Slot[] = [START_SLOT];
  for (let slot = waiting.pop(); slot; slot = waiting.pop()) {
    slots.push(slot);
    const id = stepIn(definition, slot);
    const step = id ? byId.get(id) : undefined;
    if (!step) continue;
    waiting.push(
      ...branchesOf(step)
        .map((branch): Slot => ({ after: step.id, branch }))
        .reverse(),
    );
  }
  return slots;
}

/** The slot a step is in. */
export const slotOf = (definition: FunnelDefinition, id: string): Slot | undefined =>
  slotsOf(definition).find((slot) => stepIn(definition, slot) === id);

/** A new step as the editor adds it: what only the creator knows is left empty. */
export function newStep(type: StepType, id: string): FunnelStep {
  switch (type) {
    case 'page':
      return { id, type, pageId: null, item: null, timeoutDays: 7, next: null };
    case 'action':
      return { id, type, action: null, next: null };
    case 'untag':
      return { id, type, tag: null, next: null };
    case 'access':
      return { id, type, item: null, forGood: false, days: 7, next: null };
    case 'coupon':
      return {
        id,
        type,
        discount: 'percent',
        value: null,
        currency: 'PLN',
        appliesTo: 'all',
        item: null,
        validFor: 3,
        unit: 'days',
        next: null,
      };
    case 'wait':
      return { id, type, amount: 1, unit: 'days', workdays: false, next: null };
    case 'condition':
      return { id, type, rule: null, yes: null, no: null };
    case 'until':
      return { id, type, rule: null, timeoutDays: 7, yes: null, no: null };
    case 'date':
      return { id, type, mode: 'weekday', date: null, weekday: 1, time: '09:00', next: null };
    case 'alert':
      return { id, type, text: '', next: null };
    case 'notice':
      return { id, type, title: '', text: '', link: null, button: '', email: true, next: null };
    case 'goto':
      return { id, type, target: null };
    case 'move':
      return { id, type, funnelId: null };
  }
}

/** Whether a new step of this type can go there. Nothing follows a jump or a move, so they only end a branch. */
export function canInsert(definition: FunnelDefinition, slot: Slot, type: StepType): boolean {
  const there = stepIn(definition, slot);
  return (
    there !== undefined &&
    definition.steps.length < FUNNEL_STEPS_MAX &&
    ((type !== 'goto' && type !== 'move') || there === null)
  );
}

/** Puts a new step into the slot; what was there follows it, on the "yes" branch of a step that has two. */
export function insertStep(
  definition: FunnelDefinition,
  slot: Slot,
  step: FunnelStep,
): FunnelDefinition {
  if (!canInsert(definition, slot, step.type)) return definition;
  const there = stepIn(definition, slot) ?? null;
  const placed: FunnelStep = isEnd(step)
    ? step
    : isFork(step)
      ? { ...step, yes: there, no: null }
      : { ...step, next: there };
  return tidy(link({ ...definition, steps: [...definition.steps, placed] }, slot, step.id));
}

/**
 * Removes a step and joins what was around it. Of a step with two branches only the branch in `keep` stays, or none;
 * jumps to what went lose their target.
 */
export function removeStep(
  definition: FunnelDefinition,
  id: string,
  keep?: 'yes' | 'no',
): FunnelDefinition {
  const step = byIdOf(definition).get(id);
  const slot = slotOf(definition, id);
  if (!step || !slot) return definition;
  const branch = isFork(step) ? keep : 'next';
  return tidy(link(definition, slot, (branch && below(step, branch)) ?? null));
}

/** The first end of a branch below the condition where the funnel can go on; "yes" is asked first. */
function openEnd(definition: FunnelDefinition, id: string): Slot | undefined {
  const inside = new Set(branchFrom(definition, id).map((step) => step.id));
  return slotsOf(definition).find(
    (slot) => slot.after !== null && inside.has(slot.after) && stepIn(definition, slot) === null,
  );
}

function moved(definition: FunnelDefinition, id: string, slot: Slot): FunnelDefinition | undefined {
  const step = byIdOf(definition).get(id);
  const from = slotOf(definition, id);
  const there = stepIn(definition, slot);
  if (!step || !from || there === undefined) return undefined;
  if (slot.after === id || there === id) return undefined;
  if (isEnd(step)) {
    return there === null ? link(link(definition, from, null), slot, id) : undefined;
  }
  if (!isFork(step)) {
    const joined = link(definition, from, step.next);
    return link(link(joined, { after: id, branch: 'next' }, there), slot, id);
  }
  // A condition goes with everything below it, so never into itself.
  if (branchFrom(definition, id).some((each) => each.id === slot.after)) return undefined;
  const end = there === null ? null : openEnd(definition, id);
  if (end === undefined) return undefined;
  const joined = link(link(definition, from, null), slot, id);
  return end ? link(joined, end, there) : joined;
}

export const canMove = (definition: FunnelDefinition, id: string, slot: Slot): boolean =>
  moved(definition, id, slot) !== undefined;

/**
 * Moves a step into the slot and joins what was around it. A condition takes both branches along; what it lands before
 * goes on at the end of its "yes" branch, or of "no" when "yes" ends with a jump.
 */
export function moveStep(definition: FunnelDefinition, id: string, slot: Slot): FunnelDefinition {
  const result = moved(definition, id, slot);
  return result ? tidy(result) : definition;
}

/** The step's new settings; its place in the funnel stays. */
export function updateStep(definition: FunnelDefinition, changed: FunnelStep): FunnelDefinition {
  return {
    ...definition,
    steps: definition.steps.map((step): FunnelStep => {
      if (step.id !== changed.id || step.type !== changed.type) return step;
      if (isEnd(step) || isEnd(changed)) return changed;
      if (isFork(step)) {
        return { ...changed, yes: step.yes, no: step.no } as FunnelStep;
      }
      return { ...changed, next: step.next } as FunnelStep;
    }),
  };
}

// ---- Templates -------------------------------------------------------------------------------------------------

export const FUNNEL_TEMPLATES = [
  'material-to-course',
  'course-to-next',
  'come-back',
  'blank',
] as const;
export type FunnelTemplate = (typeof FUNNEL_TEMPLATES)[number];

/** What a new funnel starts with. The creator chooses the items, pages and tags. */
export function templateDefinition(template: FunnelTemplate): FunnelDefinition {
  if (template === 'blank') return EMPTY_FUNNEL;
  if (template === 'course-to-next') {
    const steps: FunnelStep[] = [
      {
        id: 'completed',
        type: 'until',
        rule: { kind: 'course-progress', courseId: null, percent: 100 },
        timeoutDays: WAIT_DAYS_MAX,
        yes: 'coupon',
        no: null,
      },
      { ...(newStep('coupon', 'coupon') as StepOf<'coupon'>), appliesTo: 'items', next: 'tag' },
      { id: 'tag', type: 'action', action: null, next: 'offer' },
      { id: 'offer', type: 'page', pageId: null, item: null, timeoutDays: 3, next: null },
    ];
    return { ...EMPTY_FUNNEL, start: 'completed', steps };
  }
  if (template === 'come-back') {
    const steps: FunnelStep[] = [
      {
        id: 'gone',
        type: 'until',
        rule: { kind: 'inactive', days: 14 },
        timeoutDays: WAIT_DAYS_MAX,
        yes: 'reminder',
        no: null,
      },
      { ...(newStep('notice', 'reminder') as StepOf<'notice'>), next: 'wait' },
      { id: 'wait', type: 'wait', amount: 7, unit: 'days', workdays: false, next: 'still' },
      {
        id: 'still',
        type: 'condition',
        rule: { kind: 'inactive', days: 14 },
        yes: 'tell',
        no: null,
      },
      { id: 'tell', type: 'alert', text: '', next: null },
    ];
    return { ...EMPTY_FUNNEL, start: 'gone', steps };
  }
  const steps: FunnelStep[] = [
    { id: 'tag', type: 'action', action: null, next: 'wait' },
    { id: 'wait', type: 'wait', amount: 2, unit: 'days', workdays: false, next: 'page' },
    { id: 'page', type: 'page', pageId: null, item: null, timeoutDays: 7, next: 'bought' },
    { id: 'bought', type: 'condition', rule: null, yes: null, no: 'reminder' },
    { id: 'reminder', type: 'action', action: null, next: null },
  ];
  return { ...EMPTY_FUNNEL, start: 'tag', steps };
}

import { LockMode, type InferEntity } from '@mikro-orm/core';
import type { EventBus, TenantContext } from '@openeduro/platform';
import { z } from 'zod';
import { Funnel, FunnelRun, FunnelVersion } from './entity';
import { runDue } from './events';
import { lockPerson } from './lock';
import {
  RUN_STEPS_MAX,
  TAG_ANSWER_HOURS,
  waitUntil,
  type FunnelDefinition,
  type FunnelItem,
  type FunnelRule,
  type FunnelStep,
  type StepOf,
} from './rules';
import type { FunnelServices } from './services';

// People's way through the funnels (ADR 0046). Every change of a person's place goes: the person's lock, the funnel
// (shared: a pause, publishing or deletion waits, and is waited for), the run. A person takes as many steps as they can
// in one transaction, up to one that has to wait; its job is queued in that transaction, so neither exists alone.

type RunRow = InferEntity<typeof FunnelRun>;

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const TAG_ANSWER_MS = TAG_ANSWER_HOURS * HOUR_MS;
/** A job starts by the database's clock and the time is checked by the worker's. */
const CLOCK_TOLERANCE_MS = 5 * 60_000;

/** The funnel as it is now, kept from changing; null when it was deleted. */
const holdFunnel = ({ em }: TenantContext, id: string) =>
  em.findOne(Funnel, { id }, { lockMode: LockMode.PESSIMISTIC_READ, refresh: true });

function finish(run: RunRow, status: 'done' | 'goal' | 'stopped', now: Date): void {
  run.status = status;
  run.stepId = null;
  run.dueAt = null;
  run.finishedAt = now;
}

/** Whether the rule holds for the person; null while the mailing service is asked, since `since`. */
async function holds(
  context: TenantContext,
  services: FunnelServices,
  userId: string,
  rule: FunnelRule,
  since: Date,
): Promise<boolean | null> {
  switch (rule.kind) {
    case 'has-item':
      return services.hasItem(context, userId, rule.item);
    case 'marketing-consent':
      return services.hasMarketingConsent(context, userId);
    case 'has-tag':
      return services.mailing.hasTag(context, { userId, tag: rule.tag, since });
    case 'course-progress': {
      if (!rule.courseId || !rule.percent) return false;
      return (await services.learned(context, userId, rule.courseId)).percent >= rule.percent;
    }
    case 'lesson-done': {
      if (!rule.courseId || !rule.lessonId) return false;
      const { lessonIds } = await services.learned(context, userId, rule.courseId);
      return lessonIds.has(rule.lessonId);
    }
  }
}

/** Whether the offer did its work: the person has the item, or what the page gives or sells. */
async function pageDone(
  context: TenantContext,
  services: FunnelServices,
  userId: string,
  { pageId, item }: StepOf<'page'>,
): Promise<boolean> {
  const offered = pageId ? await services.pageItem(context, pageId) : item;
  return Boolean(offered) && services.hasItem(context, userId, offered as FunnelItem);
}

/** Gives the person their code, valid from now. */
async function giveCoupon(
  context: TenantContext,
  services: FunnelServices,
  userId: string,
  { discount, value, currency, appliesTo, item, validFor, unit }: StepOf<'coupon'>,
  now: Date,
): Promise<void> {
  if (!value || !validFor) return;
  const endsAt = new Date(now.getTime() + validFor * (unit === 'days' ? DAY_MS : HOUR_MS));
  await services.giveCoupon(context, {
    userId,
    discount,
    value,
    currency,
    appliesTo,
    item: appliesTo === 'items' ? item : null,
    endsAt,
  });
}

/** Does the step for the person: where they go next, or until when they stay. */
async function take(
  context: TenantContext,
  services: FunnelServices,
  userId: string,
  step: FunnelStep,
  now: Date,
): Promise<{ next: string | null } | { until: Date }> {
  switch (step.type) {
    case 'page':
      if (await pageDone(context, services, userId, step)) return { next: step.next };
      return { until: new Date(now.getTime() + (step.timeoutDays ?? 0) * DAY_MS) };
    case 'until':
      if (step.rule && (await holds(context, services, userId, step.rule, now))) {
        return { next: step.yes };
      }
      return { until: new Date(now.getTime() + (step.timeoutDays ?? 0) * DAY_MS) };
    case 'wait':
      return {
        until: waitUntil(
          now,
          { ...step, amount: step.amount ?? 0 },
          await services.timeZone(context),
        ),
      };
    case 'condition': {
      const holding = step.rule && (await holds(context, services, userId, step.rule, now));
      if (step.rule && holding === null) return { until: new Date(now.getTime() + TAG_ANSWER_MS) };
      return { next: holding ? step.yes : step.no };
    }
    case 'goto':
      return { next: step.target };
    case 'action':
      // A mailing may only reach people who agreed to it (ADR 0042), whatever the creator's steps say.
      if (step.action && (await services.hasMarketingConsent(context, userId))) {
        await services.mailing.addTag(context, { userId, tag: step.action.tag });
      }
      return { next: step.next };
    case 'untag':
      if (step.tag && (await services.hasMarketingConsent(context, userId))) {
        await services.mailing.removeTag(context, { userId, tag: step.tag });
      }
      return { next: step.next };
    case 'access': {
      const until = step.forGood ? null : new Date(now.getTime() + (step.days ?? 0) * DAY_MS);
      if (step.item) await services.giveAccess(context, { userId, item: step.item, until });
      return { next: step.next };
    }
    case 'coupon':
      await giveCoupon(context, services, userId, step, now);
      return { next: step.next };
  }
}

/** Takes the person from `stepId` on, up to a step that waits or the end. */
async function walk(
  context: TenantContext,
  services: FunnelServices,
  run: RunRow,
  { steps }: FunnelDefinition,
  stepId: string | null,
  now: Date,
): Promise<void> {
  const byId = new Map(steps.map((step) => [step.id, step]));
  const { em } = context;
  let next = stepId;
  for (;;) {
    const step = next === null ? undefined : byId.get(next);
    if (!step) {
      finish(run, 'done', now);
      break;
    }
    if (run.steps >= RUN_STEPS_MAX) {
      finish(run, 'stopped', now);
      break;
    }
    run.stepId = step.id;
    run.steps += 1;
    const taken = await take(context, services, run.userId, step, now);
    if ('until' in taken) {
      run.dueAt = taken.until;
      await em.flush();
      await services.events.emit(
        context,
        runDue,
        { runId: run.id, step: run.steps },
        { startAfter: taken.until },
      );
      return;
    }
    next = taken.next;
  }
  await em.flush();
}

/** A person at a condition waits for the mailing service: on with its answer, or without the tag when none came. */
async function decide(
  context: TenantContext,
  services: FunnelServices,
  run: RunRow,
  definition: FunnelDefinition,
  step: Extract<FunnelStep, { type: 'condition' }>,
  now: Date,
): Promise<void> {
  const dueAt = run.dueAt?.getTime() ?? 0;
  const holding =
    step.rule &&
    (await holds(context, services, run.userId, step.rule, new Date(dueAt - TAG_ANSWER_MS)));
  if (holding === null && step.rule && dueAt > now.getTime() + CLOCK_TOLERANCE_MS) return;
  await walk(context, services, run, definition, holding ? step.yes : step.no, now);
}

/** Looks at a waiting person again: out with the goal, on when their step is over, or left where they are. */
async function wake(
  context: TenantContext,
  services: FunnelServices,
  run: RunRow,
  now: Date,
): Promise<void> {
  const { em } = context;
  const { definition } = await em.findOneOrFail(FunnelVersion, { id: run.version.id });
  if (definition.goal && (await services.hasItem(context, run.userId, definition.goal))) {
    finish(run, 'goal', now);
    await em.flush();
    return;
  }
  const step = definition.steps.find(({ id }) => id === run.stepId);
  if (step?.type === 'condition') {
    await decide(context, services, run, definition, step, now);
    return;
  }
  const due = (run.dueAt?.getTime() ?? 0) <= now.getTime() + CLOCK_TOLERANCE_MS;
  if (step?.type === 'until') {
    // Asked again when the time is over: a course can be completed without anything the platform tells.
    const holding = step.rule && (await holds(context, services, run.userId, step.rule, now));
    if (holding || due) {
      await walk(context, services, run, definition, holding ? step.yes : step.no, now);
    }
    return;
  }
  if (step?.type !== 'page' && step?.type !== 'wait') return;
  const over =
    due || (step.type === 'page' && (await pageDone(context, services, run.userId, step)));
  if (over) await walk(context, services, run, definition, step.next, now);
}

/** The run, locked, if it is still at that step and its funnel is not paused. */
async function holdRun(
  context: TenantContext,
  { runId, step, funnelId }: { runId: string; step?: number; funnelId: string },
): Promise<RunRow | null> {
  const funnel = await holdFunnel(context, funnelId);
  if (!funnel || funnel.pausedAt) return null;
  return context.em.findOne(
    FunnelRun,
    { id: runId, status: 'active', ...(step === undefined ? {} : { steps: step }) },
    // The run alone (`f0`): the query joins the funnel and the version, and locking those for writing too would make
    // two people in one funnel wait for each other.
    { lockMode: LockMode.PESSIMISTIC_WRITE, lockTableAliases: ['f0'], refresh: true },
  );
}

/** The job of `runDue`: again, late or for a step left behind, it changes nothing. */
export async function advanceRun(
  context: TenantContext,
  services: FunnelServices,
  { runId, step }: { runId: string; step: number },
  now: Date = new Date(),
): Promise<void> {
  const found = await context.em.findOne(FunnelRun, { id: runId });
  if (!found) return;
  await lockPerson(context, found.userId);
  const run = await holdRun(context, { runId, step, funnelId: found.funnel.id });
  if (run) await wake(context, services, run, now);
}

/** The job of `funnelResumed`: queues a look at everybody in the funnel. */
export async function wakeRuns(
  context: TenantContext,
  events: EventBus,
  funnelId: string,
): Promise<void> {
  const runs = await context.em.find(
    FunnelRun,
    { funnel: funnelId, status: 'active' },
    { fields: ['id', 'steps'], orderBy: { id: 'asc' } },
  );
  for (const run of runs) await events.emit(context, runDue, { runId: run.id, step: run.steps });
}

/** Looks at every funnel a person is in again, under their lock. */
async function wakePerson(
  context: TenantContext,
  services: FunnelServices,
  userId: string,
  now: Date,
): Promise<void> {
  // By funnel, so two transactions take the funnels in the same order.
  const active = await context.em.find(
    FunnelRun,
    { userId, status: 'active' },
    { orderBy: { funnel: 'asc' } },
  );
  for (const { id, funnel } of active) {
    const run = await holdRun(context, { runId: id, funnelId: funnel.id });
    if (run) await wake(context, services, run, now);
  }
}

/**
 * Something funnels wait for changed for the person: the mailing service told their tags, or they completed a lesson.
 * The funnels they are in are looked at again.
 */
export async function personChanged(
  context: TenantContext,
  services: FunnelServices,
  userId: string,
  now: Date = new Date(),
): Promise<void> {
  await lockPerson(context, z.uuid().parse(userId));
  await wakePerson(context, services, userId, now);
}

/** Lets the person into the funnel, unless they were in it already or have its goal. */
async function enter(
  context: TenantContext,
  services: FunnelServices,
  { funnelId, userId, item, source, at }: ReceivedItem & { funnelId: string },
  now: Date,
): Promise<void> {
  const { em, tenantId } = context;
  const funnel = await holdFunnel(context, funnelId);
  if (!funnel?.publishedVersionId || funnel.pausedAt || funnel.entryItemId !== item.id) return;
  if (!funnel.firstPublishedAt || at < funnel.firstPublishedAt) return;
  if ((await em.count(FunnelRun, { funnel: funnelId, userId })) > 0) return;
  const version = await em.findOneOrFail(FunnelVersion, { id: funnel.publishedVersionId });
  const { entry, goal, start } = version.definition;
  if (source === 'added' && !entry.includeAdded) return;
  // Asked under the person's lock: the access may have ended, or the account been deleted, since it was reported.
  if (!(await services.hasItem(context, userId, item))) return;
  if (goal && (await services.hasItem(context, userId, goal))) return;
  const run = em.create(FunnelRun, {
    tenantId,
    funnel,
    version,
    userId,
    status: 'active',
    stepId: start,
    steps: 0,
    dueAt: null,
    enteredAt: now,
    finishedAt: null,
  });
  await em.flush();
  await walk(context, services, run, version.definition, start, now);
}

const RECEIVED_SCHEMA = z.object({
  userId: z.uuid(),
  item: z.object({ kind: z.enum(['course', 'product']), id: z.uuid() }),
  source: z.enum(['own', 'added']),
  at: z.date(),
});
export interface ReceivedItem {
  userId: string;
  item: FunnelItem;
  /** `own`: the person bought or claimed it; `added`: the creator gave it, by hand or an import. */
  source: 'own' | 'added';
  /** When they got it. */
  at: Date;
}

/**
 * A person got a course or product: the funnels they are in are looked at again (it may be the goal, or what a page was
 * for), then they enter those it opens. The app reports it; the same report again changes nothing.
 */
export async function itemReceived(
  context: TenantContext,
  services: FunnelServices,
  input: ReceivedItem,
  now: Date = new Date(),
): Promise<void> {
  const received = RECEIVED_SCHEMA.parse(input);
  const { userId, item } = received;
  const { em } = context;
  await lockPerson(context, userId);
  await wakePerson(context, services, userId, now);
  const opened = await em.find(
    Funnel,
    { entryItemKind: item.kind, entryItemId: item.id, pausedAt: null },
    { fields: ['id'], orderBy: { id: 'asc' } },
  );
  for (const { id } of opened) {
    await enter(context, services, { ...received, funnelId: id }, now);
  }
}

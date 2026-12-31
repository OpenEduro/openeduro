import { randomUUID } from 'node:crypto';
import { LockMode, type InferEntity } from '@mikro-orm/core';
import type {
  EventBus,
  SearchHit,
  SearchOptions,
  TenantContext,
  UsageGate,
} from '@openeduro/platform';
import { z } from 'zod';
import { Funnel, FunnelAlert, FunnelNotice, FunnelRun, FunnelVersion } from './entity';
import { templateDefinition, type FunnelTemplate } from './edit';
import { FunnelError, isId } from './errors';
import { funnelResumed } from './events';
import { lockPerson } from './lock';
import {
  FUNNEL_NAME_MAX_LENGTH,
  FUNNEL_SCHEMA,
  FUNNEL_VERSIONS_KEPT,
  entryKeys,
  funnelProblems,
  isDateTooFar,
  isFork,
  searchKey,
  withoutNul,
  type FunnelDefinition,
  type FunnelEntry,
  type FunnelItem,
  type FunnelProblem,
  type FunnelRunStatus,
  type FunnelStatus,
  type FunnelStep,
} from './rules';
import type { FunnelServices } from './services';

type FunnelRow = InferEntity<typeof Funnel>;

export interface FunnelSummary {
  id: string;
  name: string;
  status: FunnelStatus;
  publishedAt: Date | null;
  draftSavedAt: Date;
}
/** A funnel as the list shows it. */
export interface FunnelListItem extends FunnelSummary {
  /** The draft's steps. */
  steps: number;
  /** People going through it now. */
  people: number;
}
export interface FunnelDetail extends FunnelSummary {
  /** The draft's save count; the editor sends it back, so a stale save is refused. */
  revision: number;
  draft: FunnelDefinition;
}

const NAME_SCHEMA = z.string().trim().min(1).max(FUNNEL_NAME_MAX_LENGTH).refine(withoutNul);
export const FUNNEL_LIST_PAGE_SIZE_MAX = 100;
const LIST_SCHEMA = z.object({
  query: z.string().optional(),
  page: z.int().min(1),
  pageSize: z.int().min(1).max(FUNNEL_LIST_PAGE_SIZE_MAX),
});
const DRAFT_SCHEMA = z.object({ revision: z.int().min(0), definition: z.unknown() });

function statusOf(funnel: FunnelRow): FunnelStatus {
  if (!funnel.publishedVersionId) return 'draft';
  if (funnel.pausedAt) return 'paused';
  return funnel.revision > (funnel.publishedRevision ?? 0) ? 'changed' : 'active';
}

const summaryOf = (funnel: FunnelRow): FunnelSummary => ({
  id: funnel.id,
  name: funnel.name,
  status: statusOf(funnel),
  publishedAt: funnel.publishedAt ?? null,
  draftSavedAt: funnel.draftSavedAt,
});

/** The funnel, locked until the transaction ends: people's steps wait for its changes. */
async function lockFunnel({ em }: TenantContext, id: string): Promise<FunnelRow> {
  const funnel = isId(id)
    ? await em.findOne(Funnel, { id }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true })
    : null;
  if (!funnel) throw new FunnelError('not-found');
  return funnel;
}

/** A new draft; the usage gate is asked first, in the same transaction (ADR 0018). */
async function addFunnel(
  context: TenantContext,
  usage: UsageGate,
  name: string,
  draft: FunnelDefinition,
): Promise<string> {
  await usage.assertCanCreate(context, 'funnel');
  const { em, tenantId } = context;
  const funnel = em.create(Funnel, {
    tenantId,
    name,
    searchKey: searchKey(name),
    draft,
    revision: 0,
    draftSavedAt: new Date(),
  });
  await em.flush();
  return funnel.id;
}

/** Creates a draft: empty, or with a template's steps. */
export async function createFunnel(
  context: TenantContext,
  usage: UsageGate,
  input: { name: string; template?: FunnelTemplate },
): Promise<string> {
  const name = NAME_SCHEMA.parse(input.name);
  return addFunnel(context, usage, name, templateDefinition(input.template ?? 'blank'));
}

/** Copies the funnel's draft into a new, unpublished funnel; nobody in the first one is copied. */
export async function duplicateFunnel(
  context: TenantContext,
  usage: UsageGate,
  id: string,
  name: string,
): Promise<string> {
  const parsed = NAME_SCHEMA.parse(name);
  const funnel = await getFunnel(context, id);
  if (!funnel) throw new FunnelError('not-found');
  return addFunnel(context, usage, parsed, funnel.draft);
}

export async function renameFunnel(
  context: TenantContext,
  id: string,
  name: string,
): Promise<void> {
  const parsed = NAME_SCHEMA.parse(name);
  const funnel = await lockFunnel(context, id);
  funnel.name = parsed;
  funnel.searchKey = searchKey(parsed);
  await context.em.flush();
}

export async function getFunnel({ em }: TenantContext, id: string): Promise<FunnelDetail | null> {
  const funnel = isId(id) ? await em.findOne(Funnel, { id }) : null;
  return funnel && { ...summaryOf(funnel), revision: funnel.revision, draft: funnel.draft };
}

/** The platform's funnels by name (compared without case or diacritics), a page at a time. */
export async function listFunnels(
  context: TenantContext,
  options: { query?: string | undefined; page: number; pageSize: number },
): Promise<{ funnels: FunnelListItem[]; total: number }> {
  const { em } = context;
  const { query, page, pageSize } = LIST_SCHEMA.parse(options);
  // PostgreSQL refuses a NUL in a text parameter, and no name has one.
  if (query && !withoutNul(query)) return { funnels: [], total: 0 };
  // Plain text for ILIKE: `%`, `_` and `\` lose their meaning.
  const pattern = searchKey(query?.trim() ?? '').replace(/[\\%_]/g, '\\$&');
  const [rows, total] = await em.findAndCount(
    Funnel,
    pattern ? { searchKey: { $ilike: `%${pattern}%` } } : {},
    {
      orderBy: { searchKey: 'asc', id: 'asc' },
      limit: pageSize,
      offset: (page - 1) * pageSize,
    },
  );
  const people = await peopleIn(
    context,
    rows.map(({ id }) => id),
  );
  return {
    funnels: rows.map((row) => ({
      ...summaryOf(row),
      steps: row.draft.steps.length,
      people: people.get(row.id) ?? 0,
    })),
    total,
  };
}

/** How many people go through each of the funnels now. */
async function peopleIn({ em }: TenantContext, ids: string[]): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map();
  const rows = await em.execute<{ id: string; people: number }[]>(
    `select funnel_id as id, count(*)::int as people from funnel_run
     where status = 'active' and funnel_id in (${ids.map(() => '?').join(', ')}) group by funnel_id`,
    ids,
  );
  return new Map(rows.map(({ id, people }) => [id, people]));
}

/** The panel search (`/admin/search`): funnels by name. */
export async function searchFunnels(
  context: TenantContext,
  query: string,
  { limit }: SearchOptions,
): Promise<SearchHit[]> {
  const { funnels } = await listFunnels(context, { query, page: 1, pageSize: limit });
  return funnels.map(({ id, name }) => ({ kind: 'funnel', id, title: name }));
}

/** Saves the editor's draft: refused when another save came first, or when it is no funnel. It may be unfinished. */
export async function saveFunnelDraft(
  context: TenantContext,
  id: string,
  input: { revision: number; definition: unknown },
): Promise<{ revision: number; savedAt: Date }> {
  const { revision, definition } = DRAFT_SCHEMA.parse(input);
  const funnel = await lockFunnel(context, id);
  if (funnel.revision !== revision) throw new FunnelError('conflict');
  const parsed = FUNNEL_SCHEMA.safeParse(definition);
  if (!parsed.success) throw new FunnelError('invalid-definition');
  funnel.draft = parsed.data;
  funnel.revision += 1;
  funnel.draftSavedAt = new Date();
  await context.em.flush();
  return { revision: funnel.revision, savedAt: funnel.draftSavedAt };
}

/** The course or product a step names. */
function itemOf(step: FunnelStep): FunnelItem | null {
  if (step.type === 'page' || step.type === 'access') return step.item;
  if (step.type === 'notice') {
    return step.link && step.link.kind !== 'page'
      ? { kind: step.link.kind, id: step.link.id }
      : null;
  }
  if (step.type === 'coupon') return step.appliesTo === 'items' ? step.item : null;
  if (!isFork(step)) return null;
  if (step.rule?.kind === 'has-item') return step.rule.item;
  if (step.rule?.kind === 'course-progress' && step.rule.courseId) {
    return { kind: 'course', id: step.rule.courseId };
  }
  return null;
}

/** What a step names that the platform does not have (any more). */
async function missingFor(
  context: TenantContext,
  services: FunnelServices,
  funnelId: string,
  step: FunnelStep,
): Promise<FunnelProblem | null> {
  if (step.type === 'page' && step.pageId && !(await services.pageItem(context, step.pageId))) {
    return { stepId: step.id, code: 'page-unavailable' };
  }
  if (
    step.type === 'notice' &&
    step.link?.kind === 'page' &&
    !(await services.isPagePublished(context, step.link.id))
  ) {
    return { stepId: step.id, code: 'page-unavailable' };
  }
  if (step.type === 'date' && step.mode === 'date' && step.date) {
    if (isDateTooFar(step.date, new Date())) return { stepId: step.id, code: 'date-too-far' };
  }
  if (step.type === 'move' && step.funnelId) {
    // Nobody enters a funnel twice, so one that leads to itself would only end.
    const target = step.funnelId !== funnelId && (await getFunnel(context, step.funnelId));
    if (!target) return { stepId: step.id, code: 'funnel-gone' };
    // Whoever got there would be lost: nobody enters a draft, and nobody is tried again.
    if (target.status === 'draft') return { stepId: step.id, code: 'funnel-draft' };
  }
  const item = itemOf(step);
  if (item && !(await services.itemExists(context, item))) {
    return { stepId: step.id, code: 'item-gone' };
  }
  const lesson = isFork(step) && step.rule?.kind === 'lesson-done' ? step.rule : null;
  if (
    lesson?.courseId &&
    lesson.lessonId &&
    !(await services.lessonExists(context, lesson.courseId, lesson.lessonId))
  ) {
    return { stepId: step.id, code: 'lesson-gone' };
  }
  const tags =
    (step.type === 'action' && step.action) ||
    (step.type === 'untag' && step.tag) ||
    (step.type === 'condition' && step.rule?.kind === 'has-tag');
  if (tags && !(await services.mailing.connected(context))) {
    return { stepId: step.id, code: 'mailing-missing' };
  }
  return null;
}

/** The courses and products an entry names. */
function entryItems(entry: FunnelEntry): FunnelItem[] {
  if (entry.kind === 'items') return entry.items;
  return entry.kind === 'completed' && entry.courseId
    ? [{ kind: 'course', id: entry.courseId }]
    : [];
}

/** Everything that keeps the draft from being published. */
async function allProblems(
  context: TenantContext,
  services: FunnelServices,
  funnelId: string,
  definition: FunnelDefinition,
): Promise<FunnelProblem[]> {
  const problems = funnelProblems(definition);
  const { entry, goal } = definition;
  const exist = async (items: FunnelItem[]) => {
    for (const item of items) if (!(await services.itemExists(context, item))) return false;
    return true;
  };
  if (!(await exist(entryItems(entry)))) problems.push({ stepId: null, code: 'entry-gone' });
  if (goal && !(await exist([goal]))) problems.push({ stepId: null, code: 'goal-gone' });
  for (const step of definition.steps) {
    const problem = await missingFor(context, services, funnelId, step);
    if (problem) problems.push(problem);
  }
  return problems;
}

/** Deletes old versions that no person's way refers to. */
async function dropOldVersions({ em }: TenantContext, funnelId: string, newest: number) {
  await em.execute(
    `delete from funnel_version v where v.funnel_id = ? and v.number <= ?
     and not exists (select 1 from funnel_run r where r.version_id = v.id)`,
    [funnelId, newest - FUNNEL_VERSIONS_KEPT],
  );
}

/**
 * Makes the draft the version new people enter; those inside finish theirs. `incomplete` names every unfinished step.
 * A paused funnel stays paused. A draft that is published already gets no new version. With `seen`, the revision the
 * creator has in front of them, a draft saved elsewhere since is refused (`conflict`).
 */
export async function publishFunnel(
  context: TenantContext,
  services: FunnelServices,
  id: string,
  seen?: number,
): Promise<{ publishedAt: Date; revision: number }> {
  const { em, tenantId } = context;
  const funnel = await lockFunnel(context, id);
  if (seen !== undefined && seen !== funnel.revision) throw new FunnelError('conflict');
  if (funnel.publishedAt && funnel.publishedRevision === funnel.revision) {
    return { publishedAt: funnel.publishedAt, revision: funnel.revision };
  }
  const definition = FUNNEL_SCHEMA.parse(funnel.draft);
  const problems = await allProblems(context, services, funnel.id, definition);
  if (problems.length > 0) throw new FunnelError('incomplete', problems);
  const last = await em.findOne(
    FunnelVersion,
    { funnel: funnel.id },
    { orderBy: { number: 'desc' }, fields: ['number'] },
  );
  const number = (last?.number ?? 0) + 1;
  const versionId = randomUUID();
  const publishedAt = new Date();
  em.create(FunnelVersion, {
    id: versionId,
    tenantId,
    funnel,
    number,
    definition,
    createdAt: publishedAt,
  });
  funnel.publishedVersionId = versionId;
  funnel.publishedAt = publishedAt;
  funnel.firstPublishedAt ??= publishedAt;
  funnel.publishedRevision = funnel.revision;
  funnel.entryKeys = entryKeys(definition.entry);
  await em.flush();
  await dropOldVersions(context, funnel.id, number);
  return { publishedAt, revision: funnel.revision };
}

/** Nobody enters or moves on until the funnel is resumed. */
export async function pauseFunnel(context: TenantContext, id: string): Promise<void> {
  const funnel = await lockFunnel(context, id);
  if (!funnel.publishedVersionId) throw new FunnelError('not-published');
  funnel.pausedAt ??= new Date();
  await context.em.flush();
}

/** Lets the funnel go on; a job then wakes everybody in it, as their times may have passed meanwhile. */
export async function resumeFunnel(
  context: TenantContext,
  events: EventBus,
  id: string,
): Promise<void> {
  const funnel = await lockFunnel(context, id);
  if (!funnel.pausedAt) return;
  funnel.pausedAt = null;
  await context.em.flush();
  await events.emit(context, funnelResumed, { funnelId: funnel.id });
}

/** Deletes the funnel with its versions and everybody's way through it. */
export async function deleteFunnel(context: TenantContext, id: string): Promise<void> {
  const funnel = await lockFunnel(context, id);
  await context.em.nativeDelete(Funnel, { id: funnel.id });
}

// ---- Data export and deletion (ADR 0015, 0041) ------------------------------------------------------------------

export interface ExportedRun {
  funnelId: string;
  funnel: string;
  userId: string;
  /** The number of the version they go through. */
  version: number;
  status: FunnelRunStatus;
  stepId: string | null;
  steps: number;
  dueAt: Date | null;
  enteredAt: Date;
  finishedAt: Date | null;
}
export interface ExportedFunnel extends FunnelSummary {
  draft: FunnelDefinition;
  versions: { number: number; publishedAt: Date; definition: FunnelDefinition }[];
  runs: Omit<ExportedRun, 'funnelId' | 'funnel'>[];
}

const runOf = (run: InferEntity<typeof FunnelRun>) => ({
  userId: run.userId,
  version: run.version.number,
  status: run.status,
  stepId: run.stepId ?? null,
  steps: run.steps,
  dueAt: run.dueAt ?? null,
  enteredAt: run.enteredAt,
  finishedAt: run.finishedAt ?? null,
});

/** Every funnel with its draft, versions and people. */
export async function exportFunnels({ em }: TenantContext): Promise<ExportedFunnel[]> {
  const funnels = await em.find(Funnel, {}, { orderBy: { searchKey: 'asc', id: 'asc' } });
  const versions = await em.find(FunnelVersion, {}, { orderBy: { number: 'desc' } });
  const runs = await em.find(
    FunnelRun,
    {},
    { populate: ['version'], orderBy: { enteredAt: 'asc', id: 'asc' } },
  );
  const versionsOf = Map.groupBy(versions, (version) => version.funnel.id);
  const runsOf = Map.groupBy(runs, (run) => run.funnel.id);
  return funnels.map((funnel) => ({
    ...summaryOf(funnel),
    draft: funnel.draft,
    versions: (versionsOf.get(funnel.id) ?? []).map(({ number, createdAt, definition }) => ({
      number,
      publishedAt: createdAt,
      definition,
    })),
    runs: (runsOf.get(funnel.id) ?? []).map(runOf),
  }));
}

/** The funnels one person went through, the oldest first. */
export async function exportStudentFunnels(
  { em }: TenantContext,
  userId: string,
): Promise<ExportedRun[]> {
  const runs = await em.find(
    FunnelRun,
    { userId: z.uuid().parse(userId) },
    { populate: ['funnel', 'version'], orderBy: { enteredAt: 'asc', id: 'asc' }, refresh: true },
  );
  return runs.map((run) => ({ funnelId: run.funnel.id, funnel: run.funnel.name, ...runOf(run) }));
}

/** Takes a person out of every funnel, with what the funnels told them, when they delete their account. */
export async function deleteStudentFunnels(context: TenantContext, userId: string): Promise<void> {
  const person = z.uuid().parse(userId);
  // A job that lets them in now is waited for; one that comes later finds that they have nothing.
  await lockPerson(context, person);
  await context.em.nativeDelete(FunnelRun, { userId: person });
  await context.em.nativeDelete(FunnelNotice, { userId: person });
  await context.em.nativeDelete(FunnelAlert, { userId: person });
}

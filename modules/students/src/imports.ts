import { LockMode, type InferEntity } from '@mikro-orm/core';
import type { EventBus, TenantContext } from '@openeduro/platform';
import { z } from 'zod';
import { StudentImport, StudentImportRow } from './entity';
import { StudentError } from './errors';
import { studentImportQueued } from './events';
import { TAGS_SCHEMA } from './profiles';
import {
  EMAIL_MAX,
  IMPORT_ROWS_MAX,
  IMPORT_STALLED_MINUTES,
  IMPORT_TARGET_KINDS,
  REFUSALS,
  STUDENT_NAME_MAX,
  STUDENT_NAME_MIN,
  type ImportRow,
  type ImportState,
  type Refusal,
} from './rules';

// The CSV import's records (ADR 0038). The app's job reads the waiting rows, makes the accounts and the accesses and
// says how each row ended: this module knows neither accounts nor courses.

const NEW_IMPORT_SCHEMA = z.object({
  rows: z
    .array(
      z.object({
        line: z.number().int().min(1),
        email: z.email().max(EMAIL_MAX),
        name: z.string().min(STUDENT_NAME_MIN).max(STUDENT_NAME_MAX).nullable(),
        tags: TAGS_SCHEMA,
      }),
    )
    .min(1)
    .max(IMPORT_ROWS_MAX),
  target: z
    .object({
      kind: z.enum(IMPORT_TARGET_KINDS),
      refId: z.uuid(),
      title: z.string().max(200),
    })
    .nullable(),
  welcome: z.boolean(),
});
export type NewImport = z.input<typeof NEW_IMPORT_SCHEMA>;
export type ImportTarget = NonNullable<NewImport['target']>;

export interface ImportStatus {
  id: string;
  state: ImportState;
  target: ImportTarget | null;
  welcome: boolean;
  total: number;
  added: number;
  updated: number;
  refused: number;
}

export interface WaitingRow extends ImportRow {
  id: string;
}

export type RowResult =
  { result: 'added' | 'updated'; accessId: string | null } | { result: 'refused'; reason: Refusal };

type ImportEntity = InferEntity<typeof StudentImport>;
const MINUTE_MS = 60_000;

function stateOf(row: ImportEntity, now: Date): ImportState {
  if (row.finishedAt) return 'done';
  const idle = now.getTime() - row.movedAt.getTime();
  return idle > IMPORT_STALLED_MINUTES * MINUTE_MS ? 'stalled' : 'running';
}

function targetOf(row: ImportEntity): ImportTarget | null {
  const kind = IMPORT_TARGET_KINDS.find((each) => each === row.targetKind);
  return kind && row.targetId ? { kind, refId: row.targetId, title: row.targetTitle ?? '' } : null;
}

/** Removes the last import with its rows, or refuses while it runs. */
async function dropLastImport({ em, tenantId }: TenantContext, now: Date): Promise<void> {
  await em.execute('select pg_advisory_xact_lock(hashtextextended(?, 0))', [
    `student-import:${tenantId}`,
  ]);
  const imports = await em.find(StudentImport, {});
  if (imports.some((row) => stateOf(row, now) === 'running')) {
    throw new StudentError('import-running');
  }
  await em.nativeDelete(StudentImport, { id: { $in: imports.map((row) => row.id) } });
}

/** Keeps the rows of a file and queues their work in the same transaction; the last import's report goes. */
export async function startImport(
  context: TenantContext,
  events: EventBus,
  input: NewImport,
  now: Date = new Date(),
): Promise<string> {
  const { rows, target, welcome } = NEW_IMPORT_SCHEMA.parse(input);
  await dropLastImport(context, now);
  const { em, tenantId } = context;
  const created = em.create(StudentImport, {
    tenantId,
    targetKind: target?.kind ?? null,
    targetId: target?.refId ?? null,
    targetTitle: target?.title ?? null,
    welcome: welcome && target !== null,
    total: rows.length,
    startedAt: now,
    movedAt: now,
    finishedAt: null,
  });
  for (const row of rows) {
    em.create(StudentImportRow, {
      ...row,
      tenantId,
      import: created,
      status: 'waiting',
      reason: null,
      accessId: null,
    });
  }
  await em.flush();
  await events.emit(context, studentImportQueued, { importId: created.id });
  return created.id;
}

/** The platform's last import and how far it got; null without one. */
export async function importStatus(
  { em }: TenantContext,
  now: Date = new Date(),
): Promise<ImportStatus | null> {
  const row = await em.findOne(StudentImport, {}, { orderBy: { startedAt: 'desc', id: 'asc' } });
  if (!row) return null;
  const count = (status: string) => em.count(StudentImportRow, { import: row.id, status });
  return {
    id: row.id,
    state: stateOf(row, now),
    target: targetOf(row),
    welcome: row.welcome,
    total: row.total,
    added: await count('added'),
    updated: await count('updated'),
    refused: await count('refused'),
  };
}

/**
 * The import a job works on, held until its transaction ends, so a job delivered twice never handles a row twice;
 * null when it is finished or gone (the creator started another, or the platform was deleted).
 */
export async function lockImport(
  { em }: TenantContext,
  importId: string,
): Promise<{ target: ImportTarget | null; welcome: boolean; startedAt: Date } | null> {
  const row = await em.findOne(
    StudentImport,
    { id: importId, finishedAt: null },
    { lockMode: LockMode.PESSIMISTIC_WRITE },
  );
  return row ? { target: targetOf(row), welcome: row.welcome, startedAt: row.startedAt } : null;
}

/** The next rows to handle, in the file's order. */
export async function waitingImportRows(
  { em }: TenantContext,
  importId: string,
  limit: number,
): Promise<WaitingRow[]> {
  const rows = await em.find(
    StudentImportRow,
    { import: importId, status: 'waiting' },
    { orderBy: { line: 'asc', id: 'asc' }, limit },
  );
  return rows.map((row) => ({
    id: row.id,
    line: row.line,
    email: row.email ?? '',
    name: row.name ?? null,
    tags: [...(row.tags ?? [])],
  }));
}

/** Records how a row ended. A row that is done forgets its personal data; a refused one keeps it for the report. */
export async function finishImportRow(
  { em }: TenantContext,
  rowId: string,
  outcome: RowResult,
  now: Date = new Date(),
): Promise<void> {
  const row = await em.findOneOrFail(StudentImportRow, { id: rowId }, { populate: ['import'] });
  row.status = outcome.result;
  if (outcome.result === 'refused') row.reason = outcome.reason;
  else {
    row.accessId = outcome.accessId;
    row.email = null;
    row.name = null;
    row.tags = null;
  }
  row.import.movedAt = now;
  await em.flush();
}

/** How many accesses the import opened so far. */
export async function openedImportAccesses(
  { em }: TenantContext,
  importId: string,
): Promise<number> {
  return em.count(StudentImportRow, { import: importId, accessId: { $ne: null } });
}

export async function finishImport(
  { em }: TenantContext,
  importId: string,
  now: Date = new Date(),
): Promise<void> {
  await em.nativeUpdate(StudentImport, { id: importId }, { finishedAt: now, movedAt: now });
}

/** The refused rows of the last import, for its report and the CSV to correct. */
export async function importRefusals({
  em,
}: TenantContext): Promise<(ImportRow & { reason: Refusal })[]> {
  const rows = await em.find(
    StudentImportRow,
    { status: 'refused' },
    { orderBy: { line: 'asc', id: 'asc' } },
  );
  return rows.map((row) => ({
    line: row.line,
    email: row.email ?? '',
    name: row.name ?? null,
    tags: [...(row.tags ?? [])],
    reason: REFUSALS.find((reason) => reason === row.reason) ?? 'item-gone',
  }));
}

/** Closes the report: the import goes with the rows it kept. A running one is `import-running`. */
export async function closeImport(context: TenantContext, now: Date = new Date()): Promise<void> {
  await dropLastImport(context, now);
}

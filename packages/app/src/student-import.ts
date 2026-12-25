import type { Auth } from '@openeduro/auth';
import { studentEnrolled } from '@openeduro/enrolments';
import {
  defineModule,
  on,
  type EventBus,
  type ModuleDefinition,
  type TenantContext,
} from '@openeduro/platform';
import { productAccessGranted } from '@openeduro/products';
import {
  IMPORT_BATCH,
  StudentError,
  addStudentTags,
  finishImport,
  finishImportRow,
  lockImport,
  openedImportAccesses,
  studentImportQueued,
  waitingImportRows,
  type ImportTarget,
  type Refusal,
  type RowResult,
  type WaitingRow,
} from '@openeduro/students';
import { StudentAccessError, openAccess } from './student-access';

/** Welcome emails of an import go out this many a minute, to keep the sender's reputation (ADR 0038). */
export const WELCOMES_PER_MINUTE = 50;
const MINUTE_MS = 60_000;

/** Why the row is refused; null for an error that is no refusal, which the job is retried for. */
function refusalOf(error: unknown): Refusal | null {
  if (error instanceof StudentError && error.code === 'too-many-tags') return 'too-many-tags';
  if (error instanceof StudentAccessError) {
    if (error.code === 'course-full') return 'course-full';
    if (error.code === 'item-gone') return 'item-gone';
  }
  return null;
}

/** One row: the account, its tags and its access. An access that lasts stays as it is. */
async function importRow(
  { em, tenantId }: TenantContext,
  { auth, events }: { auth: Auth; events: EventBus },
  row: WaitingRow,
  target: ImportTarget | null,
): Promise<RowResult> {
  // Accounts live outside the transaction: a retried batch finds them made, so its rows count as updated.
  const { userId, joined } = await auth.ensureStudent(tenantId, row.email, { name: row.name });
  const result = joined ? 'added' : 'updated';
  try {
    // A savepoint: a refusal undoes the row alone (e.g. its tags, or a bundle opened up to a full course).
    const accessId = await em.transactional(async (inner) => {
      const context = { em: inner, tenantId };
      await addStudentTags(context, userId, row.tags);
      if (!target) return null;
      return openAccess(context, events, { userId, target, notify: false }).catch(
        (error: unknown) => {
          if (error instanceof StudentAccessError && error.code === 'has-access') return null;
          throw error;
        },
      );
    });
    return { result, accessId };
  } catch (error) {
    const reason = refusalOf(error);
    if (!reason) throw error;
    return { result: 'refused', reason };
  }
}

/**
 * Announces the accesses a batch opened again, now with their emails: the import's `first` email and on, each minute's
 * share counted from the import's start. Queued with the batch, so an import that stops for good has still written to
 * everyone it gave access.
 */
async function queueWelcomes(
  context: TenantContext,
  events: EventBus,
  target: ImportTarget,
  { accessIds, first, startedAt }: { accessIds: readonly string[]; first: number; startedAt: Date },
): Promise<void> {
  for (const [index, accessId] of accessIds.entries()) {
    const minutes = Math.floor((first + index) / WELCOMES_PER_MINUTE);
    const startAfter = new Date(startedAt.getTime() + minutes * MINUTE_MS);
    if (target.kind === 'course') {
      await events.emit(
        context,
        studentEnrolled,
        { enrolmentId: accessId, welcome: true },
        { startAfter },
      );
    } else {
      await events.emit(context, productAccessGranted, { accessId, notify: true }, { startAfter });
    }
  }
}

/**
 * Does the work of a CSV import (ADR 0038): a job handles a batch of rows in its transaction and queues the next one,
 * so a failed batch is retried whole and never leaves half of its rows done.
 */
export function studentImportModule({
  auth,
  events,
}: {
  auth: () => Auth;
  events: () => Promise<EventBus>;
}): ModuleDefinition {
  return defineModule({
    id: 'student-import',
    version: '1.0.0',
    dependsOn: ['students', 'enrolments', 'products', 'payments'],
    listens: [
      on(studentImportQueued, 'job', async ({ importId }, context) => {
        const work = await lockImport(context, importId);
        if (!work) return;
        const bus = await events();
        const first = await openedImportAccesses(context, importId);
        const accessIds: string[] = [];
        for (const row of await waitingImportRows(context, importId, IMPORT_BATCH)) {
          const outcome = await importRow(context, { auth: auth(), events: bus }, row, work.target);
          await finishImportRow(context, row.id, outcome);
          if (outcome.result !== 'refused' && outcome.accessId) accessIds.push(outcome.accessId);
        }
        if (work.welcome && work.target) {
          await queueWelcomes(context, bus, work.target, {
            accessIds,
            first,
            startedAt: work.startedAt,
          });
        }
        if ((await waitingImportRows(context, importId, 1)).length > 0) {
          await bus.emit(context, studentImportQueued, { importId });
          return;
        }
        await finishImport(context, importId);
      }),
    ],
  });
}

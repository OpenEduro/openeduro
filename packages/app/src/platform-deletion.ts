import { deletePlatformAccounts, type Auth } from '@openeduro/auth';
import { deleteTenantFiles, type FileStorage } from '@openeduro/files';
import {
  deletionCancelled,
  deletionDue,
  deletionScheduled,
  getProfile,
} from '@openeduro/organization';
import {
  defineModule,
  deleteTenantData,
  on,
  type ModuleDefinition,
  type Registry,
} from '@openeduro/platform';

/** A failed deletion (e.g. the database restarting) is retried every hour for about a day before it needs attention. */
const DELETION_RETRIES = { retryLimit: 24, retryDelaySeconds: 60 * 60, retryBackoff: false };

/**
 * The job starts by the database's clock and checks the due time by the worker's: a worker clock slightly behind
 * must not turn the job into a no-op that never comes back.
 */
const CLOCK_TOLERANCE_MS = 5 * 60 * 1000;

/**
 * Deletes a platform when its scheduled deletion is due (ADR 0015): its files in storage (ADR 0025), the tenant's
 * rows in every installed module, then the organization and the people who belong to no other one. A cancelled or rescheduled deletion leaves the
 * job with nothing to do. The accounts go last, so a failure there rolls the module data back for the retry.
 * The owners are emailed when the deletion is requested and when it is cancelled (ADR 0017).
 *
 * A hosted edition that adds modules creates this module with its own registry, so their data goes too.
 */
export function platformDeletionModule({
  registry,
  auth,
  storage,
}: {
  registry: () => Registry;
  auth: () => Auth;
  storage: () => FileStorage;
}): ModuleDefinition {
  return defineModule({
    id: 'platform-deletion',
    version: '1.0.0',
    dependsOn: ['organization', 'files'],
    listens: [
      // A notice describes the deletion as it stands when the job runs: a request cancelled before its notice went
      // out, or a cancellation followed by a new request, sends nothing, so owners never read an outdated state.
      on(deletionScheduled, 'job', async (_payload, context) => {
        const { deletionDueAt, timeZone } = await getProfile(context);
        if (!deletionDueAt) return;
        await auth().sendDeletionNotice(context.tenantId, {
          kind: 'deletionScheduled',
          dueAt: deletionDueAt,
          timeZone,
        });
      }),
      on(deletionCancelled, 'job', async (_payload, context) => {
        if ((await getProfile(context)).deletionDueAt) return;
        await auth().sendDeletionNotice(context.tenantId, { kind: 'deletionCancelled' });
      }),
      on(
        deletionDue,
        'job',
        async (_payload, context) => {
          const { deletionDueAt } = await getProfile(context);
          if (!deletionDueAt || deletionDueAt.getTime() > Date.now() + CLOCK_TOLERANCE_MS) return;
          // Storage first: the files go by the platform's prefix, which a retry can repeat at no cost.
          await deleteTenantFiles(storage(), context.tenantId);
          await deleteTenantData(context, registry());
          await deletePlatformAccounts(auth(), context.tenantId);
        },
        DELETION_RETRIES,
      ),
    ],
  });
}

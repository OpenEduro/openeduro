import { deletePlatformAccounts, type Auth } from '@openeduro/auth';
import { deletionScheduled, getProfile } from '@openeduro/organization';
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
 * Deletes a platform when its scheduled deletion is due (ADR 0015): the tenant's rows in every installed module,
 * then the organization and the people who belong to no other one. A cancelled or rescheduled deletion leaves the
 * job with nothing to do. The accounts go last, so a failure there rolls the module data back for the retry.
 *
 * A hosted edition that adds modules creates this module with its own registry, so their data goes too.
 */
export function platformDeletionModule({
  registry,
  auth,
}: {
  registry: () => Registry;
  auth: () => Auth;
}): ModuleDefinition {
  return defineModule({
    id: 'platform-deletion',
    version: '1.0.0',
    dependsOn: ['organization'],
    listens: [
      on(
        deletionScheduled,
        'job',
        async (_payload, context) => {
          const { deletionDueAt } = await getProfile(context);
          if (!deletionDueAt || deletionDueAt.getTime() > Date.now() + CLOCK_TOLERANCE_MS) return;
          await deleteTenantData(context, registry());
          await deletePlatformAccounts(auth(), context.tenantId);
        },
        DELETION_RETRIES,
      ),
    ],
  });
}

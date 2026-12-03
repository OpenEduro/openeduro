import type { MikroORM } from '@mikro-orm/postgresql';
import { connectApp, withTenant } from '@openeduro/db';
import type { PgBoss } from 'pg-boss';
import { z } from 'zod';
import { startJobQueue } from './jobs';
import type { RegisteredListener, Registry } from './registry';

export interface Worker {
  stop(): Promise<void>;
}

const JOB_DATA = z.object({ tenantId: z.uuid(), payload: z.unknown() });
const POLLING_INTERVAL_SECONDS = 1;

/**
 * Handles one job inside `withTenant()` for the tenant that emitted it. A job whose data does not validate can
 * never succeed, so it is logged (queue and job id only, no payload) and dropped instead of retried. A failed
 * attempt is logged the same way and rethrown for pg-boss to retry: finished jobs, failed ones included, are
 * deleted a day later (ADR 0021), so the log is what remains. Only the error's class is logged, since a message
 * can quote personal data.
 */
async function handleJob(
  orm: MikroORM,
  queue: string,
  { listener }: RegisteredListener,
  job: { id: string; data: unknown },
): Promise<void> {
  const data = JOB_DATA.safeParse(job.data);
  const payload = data.success ? listener.event.schema.safeParse(data.data.payload) : undefined;
  if (!data.success || !payload?.success) {
    console.error(
      `Dropping job ${job.id} on queue ${queue}: its data does not match the event schema`,
    );
    return;
  }
  const { tenantId } = data.data;
  try {
    await withTenant(orm, tenantId, (em) => listener.handle(payload.data, { em, tenantId }));
  } catch (error) {
    const kind = error instanceof Error ? error.name : typeof error;
    console.error(`Job ${job.id} on queue ${queue} failed (${kind})`);
    throw error;
  }
}

function logMaintenanceFailure(error: unknown): void {
  console.error(
    'Job queue maintenance failed:',
    error instanceof Error ? error.message : String(error),
  );
}

/**
 * Runs every `job` listener of the registry (ADR 0010) and the job queue maintenance (ADR 0021). A first pass runs
 * before any job is fetched, so a job whose expiry passed while no worker ran is retried at once instead of after
 * the first interval. Maintenance is housekeeping: a failed pass is logged and the worker still runs jobs.
 */
export async function startWorker({
  registry,
  databaseUrl,
}: {
  registry: Registry;
  /** Application role connection (DATABASE_URL). */
  databaseUrl: string;
}): Promise<Worker> {
  const orm = await connectApp({ clientUrl: databaseUrl, entities: [...registry.entities] });
  let boss: PgBoss | undefined;
  try {
    boss = await startJobQueue(databaseUrl, { maintenance: true });
    await boss.supervise().catch(logMaintenanceFailure);
    for (const queue of registry.jobQueues) {
      const entry = registry.jobListener(queue);
      if (!entry) throw new Error(`No listener for job queue "${queue}"`);
      await boss.work(queue, { pollingIntervalSeconds: POLLING_INTERVAL_SECONDS }, async (jobs) => {
        for (const job of jobs) await handleJob(orm, queue, entry, job);
      });
    }
  } catch (error) {
    await Promise.allSettled([boss?.stop({ graceful: false }), orm.close(true)]);
    throw error;
  }

  const running = boss;
  return {
    async stop() {
      try {
        await running.stop({ graceful: true });
      } finally {
        await orm.close(true);
      }
    },
  };
}

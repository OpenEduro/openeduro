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
    console.error(`Job ${job.id} on queue ${queue} failed (${errorKind(error)})`);
    throw error;
  }
}

/** The error's class and, when it has one, its code (e.g. a PostgreSQL SQLSTATE): never its message. */
function errorKind(error: unknown): string {
  if (!(error instanceof Error)) return typeof error;
  const code: unknown = (error as { code?: unknown }).code;
  return typeof code === 'string' || typeof code === 'number'
    ? `${error.name} ${code}`
    : error.name;
}

/**
 * How often the worker asks for a maintenance pass. pg-boss claims each queue's monitor (every minute) and deletion
 * (every hour) on its row, so asking more often than that only lets a pass start on time, and several workers
 * never repeat one (ADR 0021).
 */
const MAINTENANCE_TICK_MS = 30_000;

function logMaintenanceFailure(error: unknown): void {
  console.error(
    'Job queue maintenance failed:',
    error instanceof Error ? error.message : String(error),
  );
}

/**
 * Runs pg-boss's maintenance pass now and then on every tick, one pass at a time; a failed pass is logged and the
 * next tick tries again. The worker drives it instead of pg-boss's `supervise` option, which would also start
 * pg-boss's flow poll: it writes `pgboss.version`, which the application role must not (ADR 0010, 0021).
 */
function startMaintenance(boss: PgBoss): { stop(): Promise<void> } {
  let pass: Promise<void> | undefined;
  const tick = (): void => {
    if (pass) return;
    pass = boss
      .supervise()
      .catch(logMaintenanceFailure)
      .finally(() => {
        pass = undefined;
      });
  };
  tick();
  const timer = setInterval(tick, MAINTENANCE_TICK_MS);
  return {
    async stop() {
      clearInterval(timer);
      await pass;
    },
  };
}

/**
 * Runs every `job` listener of the registry (ADR 0010) and the job queue maintenance (ADR 0021). The first pass
 * starts with the worker, so a job whose expiry passed while no worker ran is retried at once; it runs in the
 * background, so a long first pass (e.g. deleting a backlog of old jobs) never delays the jobs. Maintenance is
 * housekeeping: a failed pass is logged and the worker still runs jobs.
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
    boss = await startJobQueue(databaseUrl);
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
  const maintenance = startMaintenance(running);
  return {
    async stop() {
      try {
        await maintenance.stop();
        await running.stop({ graceful: true });
      } finally {
        await orm.close(true);
      }
    },
  };
}

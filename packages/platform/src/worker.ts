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
 * never succeed, so it is logged (queue and job id only, no payload) and dropped instead of retried.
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
  await withTenant(orm, tenantId, (em) => listener.handle(payload.data, { em, tenantId }));
}

/**
 * Runs every `job` listener of the registry (ADR 0010) and the job queue maintenance (ADR 0021). The first
 * maintenance pass runs before any job is fetched, so jobs left active by a worker that stopped are retried right
 * away instead of after the first interval.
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
    await boss.supervise();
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

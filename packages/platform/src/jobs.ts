import type { EntityManager } from '@mikro-orm/postgresql';
import { CompiledQuery } from 'kysely';
import { PgBoss } from 'pg-boss';

/** pg-boss tables live in their own schema, exempt from tenant RLS; jobs carry their tenant id (ADR 0010). */
export const JOB_SCHEMA = 'pgboss';

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * Retention of every job queue (ADR 0021), set by `pnpm db:migrate`. The `pgboss` schema has no tenant RLS, so
 * finished jobs are kept only a day.
 */
export const JOB_RETENTION = {
  /** An active job whose worker stopped is retried (or failed) this long after it started. */
  expireInSeconds: 15 * MINUTE,
  /** A job still waiting this long after it may start is deleted. */
  retentionSeconds: 14 * DAY,
  /** A completed, failed or cancelled job is deleted this long after it finished. */
  deleteAfterSeconds: DAY,
} as const;

/**
 * A pg-boss instance for the application role: it never creates or migrates its schema (the owner does that in
 * `pnpm db:migrate`), does no scheduling and arms none of pg-boss's own timers (`supervise: false`; its flow poll
 * would write `pgboss.version`). The worker drives the maintenance with `boss.supervise()` (ADR 0021): a pass
 * expires stuck jobs at most once a minute and deletes old ones at most once an hour per queue. Whatever would
 * need more rights than the role has is off, so a pass never fails on it: index rebuilds (DDL) and the warning,
 * queue statistics and vacuum checks.
 */
export async function startJobQueue(databaseUrl: string): Promise<PgBoss> {
  const boss = new PgBoss({
    connectionString: databaseUrl,
    schema: JOB_SCHEMA,
    migrate: false,
    createSchema: false,
    schedule: false,
    supervise: false,
    monitorIntervalSeconds: MINUTE,
    maintenanceIntervalSeconds: HOUR,
    reindex: false,
    persistWarnings: false,
    persistQueueStats: false,
    monitorVacuum: false,
  });
  boss.on('error', (error: Error) => console.error('Job queue error:', error.message));
  // pg-boss's warnings (slow query, backlog, paused queue) are not stored (ADR 0021); their data holds SQL values,
  // so only the message is logged.
  boss.on('warning', (warning: { message: string }) =>
    console.warn('Job queue warning:', warning.message),
  );
  await boss.start();
  return boss;
}

interface TransactionExecutor {
  executeQuery(query: CompiledQuery): Promise<{ rows: unknown[] }>;
}

/**
 * Runs pg-boss's SQL on the entity manager's open transaction, so a job is only created if that transaction
 * commits (the outbox pattern).
 */
export function transactionDatabase(em: EntityManager): {
  executeSql(text: string, values?: unknown[]): Promise<{ rows: unknown[] }>;
} {
  const transaction = em.getTransactionContext<TransactionExecutor>();
  if (!transaction) throw new Error('No open transaction: emit events inside withTenant()');
  return {
    async executeSql(text, values = []) {
      const result = await transaction.executeQuery(CompiledQuery.raw(text, values));
      return { rows: result.rows };
    },
  };
}

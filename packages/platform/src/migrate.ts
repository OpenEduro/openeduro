import { migrateAuth } from '@openeduro/auth';
import { APP_ROLE, coreMigrations, createOrm, migrate } from '@openeduro/db';
import type { PostgreSqlConnection } from '@mikro-orm/postgresql';
import { PgBoss } from 'pg-boss';
import { JOB_RETENTION, JOB_SCHEMA } from './jobs';
import type { Registry } from './registry';

export interface MigrationReport {
  migrations: string[];
  auth: string[];
  queues: string[];
}

/**
 * Installs or upgrades the pg-boss schema and the module job queues as the owner, then lets the application role
 * use them. Runs on every migrate, so tables added by a pg-boss upgrade get their grants too.
 */
export async function installJobQueues({
  adminUrl,
  queues,
}: {
  adminUrl: string;
  queues: readonly string[];
}): Promise<string[]> {
  const boss = new PgBoss({
    connectionString: adminUrl,
    schema: JOB_SCHEMA,
    supervise: false,
    schedule: false,
  });
  const created: string[] = [];
  await boss.start();
  try {
    for (const queue of queues) {
      if (await boss.getQueue(queue)) {
        // Queues created before ADR 0021 (or with an older retention) get the current one.
        await boss.updateQueue(queue, JOB_RETENTION);
        continue;
      }
      await boss.createQueue(queue, JOB_RETENTION);
      created.push(queue);
    }
  } finally {
    await boss.stop({ graceful: false });
  }

  const admin = await createOrm({ clientUrl: adminUrl, entities: [] });
  try {
    await grantJobQueueAccess(admin.em.getConnection());
  } finally {
    await admin.close(true);
  }
  return created;
}

/**
 * Columns of `pgboss.queue` that the worker's maintenance writes (ADR 0021): its claims on a queue's monitor and
 * maintenance passes, and the cached counters. Never a queue's settings (retry, expiry, retention, dead letter,
 * pause), which only `pnpm db:migrate` sets. A pg-boss upgrade that writes another column fails the maintenance
 * tests until it is listed here.
 */
const QUEUE_MAINTENANCE_COLUMNS = [
  'monitor_claim_on',
  'monitor_on',
  'maintain_on',
  'deferred_count',
  'blocked_count',
  'queued_count',
  'ready_count',
  'active_count',
  'failed_count',
  'total_count',
  'retained_count',
  'retained_on',
  'ready_history',
  'singletons_active',
] as const;

/**
 * The application role may use jobs (including moving them between states, which deletes and re-inserts rows),
 * register worker instances, read the queue list and schema version, and do the queue maintenance: update the
 * queue list's claims and counters, and delete finished jobs' dependency rows (ADR 0021). Nothing else. In
 * particular it must never write pg-boss's control tables: `bam` holds SQL that the owner's pg-boss runs on the
 * next migrate (ADR 0010). Re-applied on every migrate, so partitions added by new queues are covered.
 */
async function grantJobQueueAccess(connection: PostgreSqlConnection): Promise<void> {
  const partitions = await connection.execute<{ name: string }[]>(
    `select c.relname as name
       from pg_inherits i join pg_class c on c.oid = i.inhrelid
      where i.inhparent = '${JOB_SCHEMA}.job'::regclass and c.relkind in ('r', 'p')`,
  );
  const statements = [
    `revoke all on all tables in schema ${JOB_SCHEMA} from ${APP_ROLE}`,
    `revoke all on all sequences in schema ${JOB_SCHEMA} from ${APP_ROLE}`,
    `grant usage on schema ${JOB_SCHEMA} to ${APP_ROLE}`,
    `grant select on ${JOB_SCHEMA}.version, ${JOB_SCHEMA}.queue to ${APP_ROLE}`,
    `grant update (${QUEUE_MAINTENANCE_COLUMNS.join(', ')}) on ${JOB_SCHEMA}.queue to ${APP_ROLE}`,
    `grant select, delete on ${JOB_SCHEMA}.job_dependency to ${APP_ROLE}`,
    `grant select, insert, update, delete on ${JOB_SCHEMA}.job, ${JOB_SCHEMA}.instance to ${APP_ROLE}`,
    ...partitions.map(
      ({ name }) =>
        `grant select, insert, update, delete on ${JOB_SCHEMA}."${name}" to ${APP_ROLE}`,
    ),
  ];
  for (const statement of statements) await connection.execute(statement);
}

/**
 * `pnpm db:migrate`: core and module migrations (MikroORM), the Better Auth tables, then the job queue, all as the
 * owner (`adminUrl`); finally the application role gets its login from `appUrl` (ADR 0008, 0009, 0010).
 */
export async function migrateAll({
  adminUrl,
  appUrl,
  registry,
}: {
  adminUrl: string;
  appUrl: string;
  registry: Registry;
}): Promise<MigrationReport> {
  const migrations = await migrate({
    adminUrl,
    appUrl,
    migrations: [...coreMigrations, ...registry.migrations],
  });
  const auth = await migrateAuth({ adminUrl });
  const queues = await installJobQueues({ adminUrl, queues: registry.jobQueues });
  return { migrations, auth, queues };
}

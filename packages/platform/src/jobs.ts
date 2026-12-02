import type { EntityManager } from '@mikro-orm/postgresql';
import { CompiledQuery } from 'kysely';
import { PgBoss } from 'pg-boss';

/** pg-boss tables live in their own schema, exempt from tenant RLS; jobs carry their tenant id (ADR 0010). */
export const JOB_SCHEMA = 'pgboss';

/**
 * A pg-boss instance for the application role: it never creates or migrates its schema (the owner does that in
 * `pnpm db:migrate`) and does no maintenance or scheduling.
 */
export async function startJobQueue(databaseUrl: string): Promise<PgBoss> {
  const boss = new PgBoss({
    connectionString: databaseUrl,
    schema: JOB_SCHEMA,
    migrate: false,
    createSchema: false,
    supervise: false,
    schedule: false,
  });
  boss.on('error', (error: Error) => console.error('Job queue error:', error.message));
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

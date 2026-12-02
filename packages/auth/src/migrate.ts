import { getMigrations } from 'better-auth/db/migration';
import { authPool, schemaOptions } from './auth';

/**
 * Creates and updates the Better Auth tables in the `auth` schema as the owner (DATABASE_ADMIN_URL).
 * Uses the same migration engine as the Better Auth CLI. Returns what changed (`table` or `table.column`).
 */
export async function migrateAuth({ adminUrl }: { adminUrl: string }): Promise<string[]> {
  const pool = authPool(adminUrl);
  try {
    const { toBeCreated, toBeAdded, runMigrations } = await getMigrations(schemaOptions(pool));
    const changes = [
      ...toBeCreated.map((table) => table.table),
      ...toBeAdded.flatMap((table) =>
        Object.keys(table.fields).map((field) => `${table.table}.${field}`),
      ),
    ];
    if (changes.length > 0) await runMigrations();
    return changes;
  } finally {
    await pool.end();
  }
}

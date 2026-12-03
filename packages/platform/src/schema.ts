import { createOrm } from '@openeduro/db';
import type { Registry } from './registry';

/**
 * The SQL statements that would bring the database to the installed modules' entities, without trailing semicolons;
 * empty when migrations and entities agree (ADR 0023). MikroORM compiles a tenant-scoped entity into its table,
 * indexes and forced RLS policy, so the statements are also what a module's next migration needs.
 *
 * Never drops anything: the `auth` and `pgboss` schemas are not entities, and a column dropped from an entity is
 * dropped by a hand-written migration, on purpose.
 */
export async function schemaDrift({
  adminUrl,
  registry,
}: {
  /** Owner connection (DATABASE_ADMIN_URL): only the owner sees every policy and index. */
  adminUrl: string;
  registry: Registry;
}): Promise<string[]> {
  const orm = await createOrm({ clientUrl: adminUrl, entities: [...registry.entities] });
  try {
    const sql = await orm.schema.getUpdateSchemaSQL({ wrap: false, safe: true, dropTables: false });
    return sql
      .split(/;\s*(?:\n|$)/)
      .map((statement) => statement.trim())
      .filter((statement) => statement.length > 0);
  } finally {
    await orm.close(true);
  }
}

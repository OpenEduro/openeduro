import { APP_ROLE, createOrm } from '@openeduro/db';

/** Schemas the application role may reach without tenant RLS: identities (ADR 0009) and the job queue (ADR 0010). */
export const RLS_EXEMPT_SCHEMAS = ['auth', 'pgboss'];

/**
 * Fails when, outside the exempt schemas, the application role can reach (by table or column privilege) any
 * relation that is not a table with forced RLS whose permissive policies all check `app.tenant_id`, or can TRUNCATE
 * (which bypasses
 * RLS). Views and materialized views always fail: they run as their owner. Run it against a database with every
 * module migrated (CLAUDE.md, invariant 3).
 */
export async function expectRlsCoverage(
  adminUrl: string,
  { exemptSchemas = RLS_EXEMPT_SCHEMAS }: { exemptSchemas?: string[] } = {},
): Promise<void> {
  const admin = await createOrm({ clientUrl: adminUrl, entities: [] });
  try {
    const rows = await admin.em.getConnection().execute<{ schema: string; name: string }[]>(
      `select n.nspname as schema, c.relname as name
         from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where c.relkind in ('r', 'p', 'v', 'm', 'f')
          and n.nspname not in ('pg_catalog', 'information_schema')
          and n.nspname not like 'pg_toast%'
          and (has_table_privilege(?, c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES')
               or has_any_column_privilege(?, c.oid, 'SELECT, INSERT, UPDATE, REFERENCES'))
          and (c.relkind not in ('r', 'p')
               or not (c.relrowsecurity and c.relforcerowsecurity)
               or has_table_privilege(?, c.oid, 'TRUNCATE')
               or not exists (
                 select 1 from pg_policy p
                  where p.polrelid = c.oid
                    and pg_get_expr(p.polqual, p.polrelid) like '%app.tenant_id%')
               -- Permissive policies are OR-ed: one that ignores the tenant opens the whole table.
               or exists (
                 select 1 from pg_policy p
                  where p.polrelid = c.oid
                    and p.polpermissive
                    and coalesce(pg_get_expr(p.polqual, p.polrelid), '') not like '%app.tenant_id%'))
        order by 1, 2`,
      [APP_ROLE, APP_ROLE, APP_ROLE],
    );
    const leaks = rows
      .filter((row) => !exemptSchemas.includes(row.schema))
      .map((row) => `${row.schema}.${row.name}`);
    if (leaks.length > 0) {
      throw new Error(
        `Tables the application role can reach without forced RLS: ${leaks.join(', ')}`,
      );
    }
  } finally {
    await admin.close(true);
  }
}

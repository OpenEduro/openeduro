import { Migration } from '@mikro-orm/migrations';

const TABLES = ['organization_profile', 'organization_seller'] as const;

/**
 * Gives the tables' indexes and RLS policies the names MikroORM derives from the entities, so the schema matches the
 * entities and later migrations can be generated from them (ADR 0023). Each policy is replaced in the same
 * transaction; RLS stays forced throughout.
 */
export class Migration20261204000000OrganizationOrmNames extends Migration {
  override up(): void {
    for (const table of TABLES) {
      this.addSql(`drop index "${table}_tenant_id_idx";`);
      this.addSql(
        `alter table "${table}" add constraint "${table}_tenant_id_unique" unique ("tenant_id");`,
      );
      this.addSql(`create index "${table}_tenant_id_index" on "${table}" ("tenant_id");`);
      this.addSql(`drop policy "tenant" on "${table}";`);
      this.addSql(
        `create policy "${table}_tenant_policy" on "${table}" using ("tenant_id" = current_setting('app.tenant_id')::uuid);`,
      );
    }
  }
}

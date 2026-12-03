import { Migration } from '@mikro-orm/migrations';

/**
 * Gives the table's indexes and RLS policy the names MikroORM derives from the entity, so the schema matches the
 * entity and later migrations can be generated from it (ADR 0023). The policy is replaced in the same transaction;
 * RLS stays forced throughout.
 */
export class Migration20261204000000I18nOrmNames extends Migration {
  override up(): void {
    this.addSql(
      'alter index "i18n_message_override_tenant_id_idx" rename to "i18n_message_override_tenant_id_index";',
    );
    this.addSql('drop index "i18n_message_override_tenant_id_locale_namespace_key_idx";');
    this.addSql(
      'alter table "i18n_message_override" add constraint "i18n_message_override_tenant_id_locale_namespace_key_unique" unique ("tenant_id", "locale", "namespace", "key");',
    );
    this.addSql('drop policy "tenant" on "i18n_message_override";');
    this.addSql(
      `create policy "i18n_message_override_tenant_policy" on "i18n_message_override" using ("tenant_id" = current_setting('app.tenant_id')::uuid);`,
    );
  }
}

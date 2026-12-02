import { Migration } from '@mikro-orm/migrations';

/** Tenant overrides of interface texts, with tenant RLS (ADR 0008, 0011). */
export class Migration20261202200000I18nOverrides extends Migration {
  override up(): void {
    this.addSql(`
      create table "i18n_message_override" (
        "id" uuid primary key,
        "tenant_id" uuid not null,
        "locale" varchar(16) not null,
        "namespace" varchar(64) not null,
        "key" varchar(200) not null,
        "value" text not null
      );
    `);
    this.addSql('create index on "i18n_message_override" ("tenant_id");');
    this.addSql(
      'create unique index on "i18n_message_override" ("tenant_id", "locale", "namespace", "key");',
    );
    this.addSql('alter table "i18n_message_override" enable row level security;');
    this.addSql('alter table "i18n_message_override" force row level security;');
    this.addSql(`
      create policy tenant on "i18n_message_override"
        using (tenant_id = current_setting('app.tenant_id')::uuid)
        with check (tenant_id = current_setting('app.tenant_id')::uuid);
    `);
  }
}

import { Migration } from '@mikro-orm/migrations';

/** A platform's onboarding settings, one row per tenant, with tenant RLS (ADR 0008, 0014). */
export class Migration20261203100000OrganizationProfile extends Migration {
  override up(): void {
    this.addSql(`
      create table "organization_profile" (
        "id" uuid primary key,
        "tenant_id" uuid not null,
        "role" varchar(16),
        "role_other" varchar(60),
        "offers" jsonb,
        "origin" varchar(16),
        "locale" varchar(16),
        "currency" varchar(3),
        "time_zone" varchar(64)
      );
    `);
    this.addSql('create unique index on "organization_profile" ("tenant_id");');
    this.addSql('alter table "organization_profile" enable row level security;');
    this.addSql('alter table "organization_profile" force row level security;');
    this.addSql(`
      create policy tenant on "organization_profile"
        using (tenant_id = current_setting('app.tenant_id')::uuid)
        with check (tenant_id = current_setting('app.tenant_id')::uuid);
    `);
  }
}

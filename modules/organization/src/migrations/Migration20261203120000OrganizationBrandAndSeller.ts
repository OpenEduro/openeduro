import { Migration } from '@mikro-orm/migrations';

/** The brand colour and the setup list's "hidden" mark on the profile, and the seller, with tenant RLS (ADR 0014). */
export class Migration20261203120000OrganizationBrandAndSeller extends Migration {
  override up(): void {
    this.addSql(`
      alter table "organization_profile"
        add column "brand_color" varchar(7),
        add column "setup_list_hidden_at" timestamptz;
    `);
    this.addSql(`
      create table "organization_seller" (
        "id" uuid primary key,
        "tenant_id" uuid not null,
        "kind" varchar(16) not null,
        "name" varchar(200) not null,
        "tax_id" varchar(10),
        "vat_status" varchar(16) not null,
        "street" varchar(120) not null,
        "postal_code" varchar(16) not null,
        "city" varchar(80) not null
      );
    `);
    this.addSql('create unique index on "organization_seller" ("tenant_id");');
    this.addSql('alter table "organization_seller" enable row level security;');
    this.addSql('alter table "organization_seller" force row level security;');
    this.addSql(`
      create policy tenant on "organization_seller"
        using (tenant_id = current_setting('app.tenant_id')::uuid)
        with check (tenant_id = current_setting('app.tenant_id')::uuid);
    `);
  }
}

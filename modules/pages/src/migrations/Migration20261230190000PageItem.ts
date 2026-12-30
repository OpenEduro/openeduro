import { Migration } from '@mikro-orm/migrations';

/** A sales page's course or product (ADR 0043): at most one page of a platform sells each. */
export class Migration20261230190000PageItem extends Migration {
  override up(): void {
    this.addSql(
      'alter table "page" add "item_kind" varchar(10) null, add "item_id" uuid null, add constraint "page_tenant_id_item_id_unique" unique ("tenant_id", "item_id")',
    );
  }

  override down(): void {
    this.addSql('alter table "page" drop constraint "page_tenant_id_item_id_unique"');
    this.addSql('alter table "page" drop column "item_kind", drop column "item_id"');
  }
}

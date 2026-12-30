import { Migration } from '@mikro-orm/migrations';

/**
 * `/products/<address>` shows a product (ADR 0041), so a page can no longer have an address there: such a page moves to
 * `/products-<part of its id>`. RLS is forced for the owner too, who migrates without a platform: it is lifted for the
 * update, inside the migration's transaction.
 */
export class Migration20261230170000ProductsAddress extends Migration {
  override up(): void {
    this.addSql('alter table "page" no force row level security');
    this.addSql(
      `update "page" set "path" = '/products-' || left("id"::text, 8) where "path" = '/products' or "path" like '/products/%'`,
    );
    this.addSql('alter table "page" force row level security');
  }
}

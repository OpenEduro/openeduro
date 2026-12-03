import { Migration } from '@mikro-orm/migrations';

/** When a scheduled platform deletion runs (ADR 0015). */
export class Migration20261203130000OrganizationDeletion extends Migration {
  override up(): void {
    this.addSql('alter table "organization_profile" add column "deletion_due_at" timestamptz;');
  }
}

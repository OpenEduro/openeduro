import { Migration } from '@mikro-orm/migrations';

/** The catalogue's photo, headline and tagline (ADR 0041). */
export class Migration20261230180000OrganizationCatalogue extends Migration {
  override up(): void {
    this.addSql(
      'alter table "organization_profile" add "catalogue_photo_file_id" uuid null, add "catalogue_headline" varchar(100) null, add "catalogue_tagline" varchar(160) null',
    );
  }
}

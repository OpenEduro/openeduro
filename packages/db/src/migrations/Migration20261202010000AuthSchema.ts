import { Migration } from '@mikro-orm/migrations';

/**
 * Creates the `auth` schema for Better Auth (ADR 0009) and lets the application role use the tables the
 * owner creates in it. Identities span tenants, so these tables have no tenant RLS; modules never read them
 * directly, only through `@openeduro/auth`.
 */
export class Migration20261202010000AuthSchema extends Migration {
  override up(): void {
    this.addSql('create schema if not exists auth;');
    this.addSql('grant usage on schema auth to openeduro_app;');
    this.addSql(
      'alter default privileges in schema auth grant select, insert, update, delete on tables to openeduro_app;',
    );
    this.addSql(
      'alter default privileges in schema auth grant usage, select on sequences to openeduro_app;',
    );
  }
}

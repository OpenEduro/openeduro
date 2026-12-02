import { Migration } from '@mikro-orm/migrations';

/**
 * Creates the restricted application role the app connects as (ADR 0008) and grants it access to tables
 * created from now on. The role is cluster-wide, so creating it is idempotent. `pnpm db:migrate` later gives it
 * LOGIN and the password from DATABASE_URL; migrations never hold passwords.
 */
export class Migration20261202000000AppRole extends Migration {
  override up(): void {
    this.addSql(`
      do $$
      begin
        create role openeduro_app nologin nosuperuser nobypassrls;
      exception when duplicate_object or unique_violation then null;
      end $$;
    `);
    // Roles are cluster-wide: refuse to trust a pre-existing role with extra privileges or memberships.
    this.addSql(`
      do $$
      begin
        if exists (
          select 1 from pg_roles r
          where r.rolname = 'openeduro_app'
            and (r.rolsuper or r.rolbypassrls or r.rolcreaterole or r.rolcreatedb or r.rolreplication
                 or exists (select 1 from pg_auth_members m where m.member = r.oid))
        ) then
          raise exception 'Role openeduro_app exists with extra privileges or role memberships; refusing to use it';
        end if;
      end $$;
    `);
    this.addSql('grant usage on schema public to openeduro_app;');
    this.addSql(
      'alter default privileges in schema public grant select, insert, update, delete on tables to openeduro_app;',
    );
    this.addSql(
      'alter default privileges in schema public grant usage, select on sequences to openeduro_app;',
    );
  }
}

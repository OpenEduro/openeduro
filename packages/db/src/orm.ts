import type { EntitySchema, MigrationObject } from '@mikro-orm/core';
import { Migrator } from '@mikro-orm/migrations';
import { MikroORM, defineConfig } from '@mikro-orm/postgresql';
import { Migration20261202000000AppRole } from './migrations/Migration20261202000000AppRole';
import { Migration20261202010000AuthSchema } from './migrations/Migration20261202010000AuthSchema';

/** Core migrations in order. Module migrations are added by the module registry (PLAN item 1.3). */
export const coreMigrations = [
  { name: 'Migration20261202000000AppRole', class: Migration20261202000000AppRole },
  { name: 'Migration20261202010000AuthSchema', class: Migration20261202010000AuthSchema },
];

export interface OrmOptions {
  /** PostgreSQL connection URL, e.g. `postgres://user:password@host:5432/database`. */
  clientUrl: string;
  /** Overrides the database name from `clientUrl`. */
  dbName?: string;
  entities: EntitySchema[];
  /** Migrations to run, in order; defaults to the core migrations. The platform adds module migrations. */
  migrations?: MigrationObject[];
  /** Connection pool limits; defaults to the driver's. */
  pool?: { min?: number; max?: number };
}

const DB_NAME = /^[a-z0-9_]+$/;

export function createOrm({
  clientUrl,
  dbName,
  entities,
  migrations = coreMigrations,
  pool,
}: OrmOptions): Promise<MikroORM> {
  if (dbName !== undefined && !DB_NAME.test(dbName)) {
    throw new TypeError('dbName may contain only lowercase letters, digits and underscores');
  }
  return MikroORM.init(
    defineConfig({
      clientUrl,
      ...(dbName ? { dbName } : {}),
      entities,
      ...(pool ? { pool } : {}),
      discovery: { warnWhenNoEntities: false },
      extensions: [Migrator],
      migrations: {
        migrationsList: migrations,
        snapshot: false,
        snapshotOnMigrate: false,
      },
    }),
  );
}

/**
 * Connects the application (web, worker) to the database. Refuses a privileged connection (superuser,
 * BYPASSRLS, CREATEROLE, CREATEDB, REPLICATION or a member of other roles): RLS must apply to it and it must
 * not be able to escalate (ADR 0008).
 */
export async function connectApp(options: OrmOptions): Promise<MikroORM> {
  const orm = await createOrm(options);
  const [role] = await orm.em
    .getConnection()
    .execute(
      'select rolsuper or rolbypassrls as unsafe from pg_roles where rolname = current_user',
    );
  if (role?.unsafe !== false) {
    await orm.close(true);
    throw new Error(
      'The application must not connect as a privileged role (superuser, BYPASSRLS, CREATEROLE, CREATEDB, REPLICATION or a member of other roles); use DATABASE_URL with openeduro_app (ADR 0008)',
    );
  }
  return orm;
}

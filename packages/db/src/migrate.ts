import { createOrm, type OrmOptions } from './orm';
import { APP_ROLE } from './tenant';

/**
 * Creates the database if needed and applies pending migrations as the owner (`adminUrl`). With `appUrl`,
 * it then lets the application role log in with the password from that URL. Returns the applied migrations.
 */
export async function migrate({
  adminUrl,
  appUrl,
  dbName,
  migrations,
}: {
  /** Owner connection; needs CREATEROLE (or superuser) for the first core migration. */
  adminUrl: string;
  /** Runtime connection of the application; must use the `openeduro_app` role. */
  appUrl?: string;
  dbName?: string;
  /** Migrations to run, in order; defaults to the core migrations. */
  migrations?: OrmOptions['migrations'];
}): Promise<string[]> {
  const login = appUrl ? appLogin(appUrl) : undefined;
  const orm = await createOrm({
    clientUrl: adminUrl,
    ...(dbName ? { dbName } : {}),
    ...(migrations ? { migrations } : {}),
    entities: [],
  });
  try {
    await orm.schema.ensureDatabase();
    const applied = await orm.migrator.up();
    if (login) {
      const connection = orm.em.getConnection();
      // ALTER ROLE takes no bind parameters: let PostgreSQL quote the identifier and the password.
      const [statement] = await connection.execute<{ sql: string }[]>(
        "select format('alter role %I with login password %L', ?::text, ?::text) as sql",
        [APP_ROLE, login.password],
      );
      if (!statement) throw new Error('Could not build the ALTER ROLE statement');
      const sql = statement.sql;
      await retryConcurrentRoleUpdate(() => connection.execute(sql));
    }
    return applied.map((migration) => migration.name);
  } finally {
    await orm.close(true);
  }
}

/**
 * The role is cluster-wide: databases migrated at the same time update the same `pg_authid` row, and
 * PostgreSQL then reports "tuple concurrently updated". Only that error is retried.
 */
async function retryConcurrentRoleUpdate(run: () => Promise<unknown>, attempts = 5): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await run();
      return;
    } catch (error) {
      const concurrent = /tuple concurrently updated/.test((error as Error).message);
      if (!concurrent || attempt >= attempts) throw error;
      await new Promise((resolve) => setTimeout(resolve, 50 * attempt));
    }
  }
}

function appLogin(appUrl: string): { password: string } {
  const url = new URL(appUrl);
  if (decodeURIComponent(url.username) !== APP_ROLE) {
    throw new Error(`DATABASE_URL must connect as ${APP_ROLE} (ADR 0008)`);
  }
  const password = decodeURIComponent(url.password);
  if (!password) throw new Error('DATABASE_URL must include a password for the application role');
  return { password };
}

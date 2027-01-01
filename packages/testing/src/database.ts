import { randomUUID } from 'node:crypto';
import type { EntitySchema } from '@mikro-orm/core';
import type { MikroORM } from '@mikro-orm/postgresql';
import { APP_ROLE, connectApp, createOrm, migrate, type OrmOptions } from '@openeduro/db';

const DEFAULT_TEST_URL = 'postgres://openeduro:openeduro@localhost:5432/openeduro_test';

export interface TestDatabase {
  orm: MikroORM;
  /** Name of the database, e.g. to build other connections to it with {@link withDatabase}. */
  dbName: string;
  /** Closes the connection and drops the database. */
  drop(): Promise<void>;
}

/** Connection URL of the test server (`DATABASE_URL_TEST`). */
export function testDatabaseUrl(): string {
  return process.env.DATABASE_URL_TEST ?? DEFAULT_TEST_URL;
}

/**
 * Connection URL of the application role on the test server. The role is cluster-wide, so its password is
 * shared with local development: keep `DATABASE_APP_PASSWORD_TEST` equal to the password in your DATABASE_URL.
 */
export function testAppUrl(): string {
  const url = new URL(testDatabaseUrl());
  url.username = APP_ROLE;
  url.password = process.env.DATABASE_APP_PASSWORD_TEST ?? 'openeduro_app';
  return url.toString();
}

/** The same connection URL pointed at another database. */
export function withDatabase(url: string, dbName: string): string {
  const copy = new URL(url);
  copy.pathname = `/${dbName}`;
  return copy.toString();
}

/** A unique database name for one test file. */
export function testDatabaseName(): string {
  return `openeduro_test_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
}

/** Drops a test database, disconnecting any open sessions. */
export async function dropTestDatabase(dbName: string): Promise<void> {
  const admin = await createOrm({ clientUrl: testDatabaseUrl(), dbName: 'postgres', entities: [] });
  try {
    await admin.em.getConnection().execute(`drop database if exists "${dbName}" with (force)`);
  } finally {
    await admin.close(true);
  }
}

/**
 * Creates a fresh, uniquely named database on the test server: migrations and the tables of `entities`
 * (with their RLS policies) are created as the owner, and the returned ORM connects as the application role,
 * exactly like the app does. On failure it cleans up after itself.
 */
export async function createTestDatabase({
  entities,
  extensions = [],
  pool,
}: {
  entities: EntitySchema[];
  /** PostgreSQL extensions the entities need; in a real database the module's migration creates them. */
  extensions?: string[];
  pool?: OrmOptions['pool'];
}): Promise<TestDatabase> {
  const dbName = testDatabaseName();
  try {
    await migrate({ adminUrl: testDatabaseUrl(), appUrl: testAppUrl(), dbName });
    const owner = await createOrm({ clientUrl: testDatabaseUrl(), dbName, entities });
    try {
      for (const name of extensions) {
        await owner.em.getConnection().execute(`create extension if not exists "${name}"`);
      }
      await owner.schema.update();
    } finally {
      await owner.close(true);
    }
    const orm = await connectApp({
      clientUrl: testAppUrl(),
      dbName,
      entities,
      ...(pool ? { pool } : {}),
    });
    return {
      orm,
      dbName,
      async drop() {
        try {
          await orm.close(true);
        } finally {
          await dropTestDatabase(dbName);
        }
      },
    };
  } catch (error) {
    await dropTestDatabase(dbName);
    throw error;
  }
}

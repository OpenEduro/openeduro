import type { MikroORM } from '@mikro-orm/postgresql';
import { connectApp } from '@openeduro/db';
import {
  dropTestDatabase,
  testAppUrl,
  testDatabaseName,
  testDatabaseUrl,
  withDatabase,
} from '@openeduro/testing';
import { createRegistry, migrateAll, type ModuleDefinition, type Registry } from '../src/index';

export interface PlatformTestDatabase {
  dbName: string;
  adminUrl: string;
  appUrl: string;
  registry: Registry;
  orm: MikroORM;
  drop(): Promise<void>;
}

/** A fresh database migrated exactly like `pnpm db:migrate` does, with an ORM connected as the app role. */
export async function createPlatformTestDatabase(
  modules: ModuleDefinition[],
): Promise<PlatformTestDatabase> {
  const dbName = testDatabaseName();
  const adminUrl = withDatabase(testDatabaseUrl(), dbName);
  const appUrl = withDatabase(testAppUrl(), dbName);
  const registry = createRegistry(modules);
  try {
    await migrateAll({ adminUrl, appUrl, registry });
    const orm = await connectApp({ clientUrl: appUrl, entities: [...registry.entities] });
    return {
      dbName,
      adminUrl,
      appUrl,
      registry,
      orm,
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

/** Polls until `done` holds; fails with a clear message after about 10 seconds. */
export async function eventually<T>(
  read: () => Promise<T>,
  done: (value: T) => boolean,
): Promise<T> {
  let value = await read();
  for (let attempt = 0; attempt < 100 && !done(value); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    value = await read();
  }
  if (!done(value)) throw new Error(`Timed out waiting; last value: ${JSON.stringify(value)}`);
  return value;
}

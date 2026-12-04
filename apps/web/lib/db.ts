import type { MikroORM } from '@mikro-orm/postgresql';
import { installedModules } from '@openeduro/app';
import { connectApp } from '@openeduro/db';
import { createRegistry, type Registry } from '@openeduro/platform';
import { ormFor, type OrmEntry } from './orm-cache';

export const registry: Registry = createRegistry(installedModules);

// Kept on globalThis: Next.js re-evaluates modules on hot reload, and each reload would open a new pool. One
// connection per copy of the entities (`ormFor`): route handlers are bundled apart from the pages, each bundle with its
// own copy of the modules (e.g. the Bunny webhook's route), and a hot reload of one module copies only its entities.
const store = globalThis as typeof globalThis & {
  openeduroOrmCache?: OrmEntry<MikroORM>[];
};

/** The app's database connection as the application role (DATABASE_URL, ADR 0008), opened on first use. */
export function getOrm(): Promise<MikroORM> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL is not set (see .env.example)');
  const cache = (store.openeduroOrmCache ??= []);
  return ormFor(cache, registry.entities, () =>
    connectApp({ clientUrl: databaseUrl, entities: [...registry.entities] }),
  );
}

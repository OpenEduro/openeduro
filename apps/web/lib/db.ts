import type { MikroORM } from '@mikro-orm/postgresql';
import { installedModules } from '@openeduro/app';
import { connectApp } from '@openeduro/db';
import { createRegistry, type Registry } from '@openeduro/platform';

export const registry: Registry = createRegistry(installedModules);

// Kept on globalThis: Next.js re-evaluates modules on hot reload, and each reload would open a new pool. One
// connection per copy of the entities: route handlers are bundled apart from the pages, each bundle with its own copy
// of the modules, and an ORM only knows the entity objects it was created with (e.g. the Bunny webhook's route).
const store = globalThis as typeof globalThis & {
  openeduroOrms?: WeakMap<object, Promise<MikroORM>>;
};

/** The app's database connection as the application role (DATABASE_URL, ADR 0008), opened on first use. */
export function getOrm(): Promise<MikroORM> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL is not set (see .env.example)');
  const orms = (store.openeduroOrms ??= new WeakMap());
  // This bundle's copy of the entities, told apart by the identity of its first one.
  const copy: object = registry.entities[0] ?? registry;
  const opened = orms.get(copy);
  if (opened) return opened;
  const connecting = connectApp({ clientUrl: databaseUrl, entities: [...registry.entities] });
  // Do not keep a failed attempt: the next request tries again instead of failing until a restart.
  connecting.catch(() => {
    if (orms.get(copy) === connecting) orms.delete(copy);
  });
  orms.set(copy, connecting);
  return connecting;
}

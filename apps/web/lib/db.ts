import type { MikroORM } from '@mikro-orm/postgresql';
import { installedModules } from '@openeduro/app';
import { connectApp } from '@openeduro/db';
import { createRegistry, type Registry } from '@openeduro/platform';

export const registry: Registry = createRegistry(installedModules);

// Kept on globalThis: Next.js re-evaluates modules on hot reload, and each reload would open a new pool.
const store = globalThis as typeof globalThis & { openeduroOrm?: Promise<MikroORM> };

/** The app's database connection as the application role (DATABASE_URL, ADR 0008), opened on first use. */
export function getOrm(): Promise<MikroORM> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL is not set (see .env.example)');
  if (!store.openeduroOrm) {
    const connecting = connectApp({ clientUrl: databaseUrl, entities: [...registry.entities] });
    // Do not keep a failed attempt: the next request tries again instead of failing until a restart.
    connecting.catch(() => {
      if (store.openeduroOrm === connecting) store.openeduroOrm = undefined;
    });
    store.openeduroOrm = connecting;
  }
  return store.openeduroOrm;
}

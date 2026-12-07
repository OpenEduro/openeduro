import { createEventBus, type EventBus } from '@openeduro/platform';
import { registry } from './db';
import { ormFor, type OrmEntry } from './orm-cache';

// Kept on globalThis: Next.js re-evaluates modules on hot reload, and each reload would open a new job queue client.
const store = globalThis as typeof globalThis & { openeduroBuses?: OrmEntry<EventBus>[] };

/**
 * The event bus of the installed modules (ADR 0010), opened on first use. One per copy of the modules, like the
 * database (`ormFor`): the bus only takes the event definitions of the registry it was made with, and route handlers
 * (e.g. Stripe's webhook) are bundled with copies of their own.
 */
export function getBus(): Promise<EventBus> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL is not set (see .env.example)');
  const cache = (store.openeduroBuses ??= []);
  return ormFor(cache, registry.modules, () => createEventBus({ registry, databaseUrl }));
}

import { createEventBus, type EventBus } from '@openeduro/platform';
import { registry } from './db';

// Kept on globalThis: Next.js re-evaluates modules on hot reload, and each reload would open a new job queue client.
const store = globalThis as typeof globalThis & { openeduroBus?: Promise<EventBus> };

/** The event bus of the installed modules (ADR 0010), opened on first use. */
export function getBus(): Promise<EventBus> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL is not set (see .env.example)');
  if (!store.openeduroBus) {
    const connecting = createEventBus({ registry, databaseUrl });
    connecting.catch(() => {
      if (store.openeduroBus === connecting) store.openeduroBus = undefined;
    });
    store.openeduroBus = connecting;
  }
  return store.openeduroBus;
}

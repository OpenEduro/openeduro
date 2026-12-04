import { createS3Storage, storageConfigFromEnv, type FileStorage } from '@openeduro/files';
import { secretBoxFromEnv, usageGate, type UsageGate } from '@openeduro/platform';
import { bunnyClientFromEnv, type VideoDeps } from '@openeduro/video';
import { registry } from './db';

// Kept on globalThis like the database: Next.js re-evaluates modules on hot reload.
const store = globalThis as typeof globalThis & {
  openeduroStorage?: FileStorage;
  openeduroVideo?: VideoDeps;
};

/** The installation's file storage (S3_*, ADR 0025), created on first use. */
export function getStorage(): FileStorage {
  store.openeduroStorage ??= createS3Storage(storageConfigFromEnv());
  return store.openeduroStorage;
}

/** What the video module needs: storage, ENCRYPTION_KEY's box for provider keys and the Bunny client. */
export function getVideoDeps(): VideoDeps {
  store.openeduroVideo ??= {
    storage: getStorage(),
    box: secretBoxFromEnv(),
    bunny: bunnyClientFromEnv(),
  };
  return store.openeduroVideo;
}

/** The usage gate of the installed modules (ADR 0018): the open-source app limits nothing. */
export const usage: UsageGate = usageGate(registry);

// Background worker: runs the `job` listeners of the installed modules (ADR 0010). `pnpm dev` starts it.
import { installedModules } from '@openeduro/app';
import { createRegistry, startWorker } from '@openeduro/platform';

try {
  process.loadEnvFile(new URL('../../../.env', import.meta.url));
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
}

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error('DATABASE_URL is not set (see .env.example).');
  process.exit(1);
}

const registry = createRegistry(installedModules);
const worker = await startWorker({ registry, databaseUrl });
console.log(`Worker running ${registry.jobQueues.length} job queue(s).`);

// pg-boss waits for running jobs on a graceful stop; give up after this long.
const SHUTDOWN_TIMEOUT_MS = 30_000;

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    setTimeout(() => process.exit(1), SHUTDOWN_TIMEOUT_MS).unref();
    worker
      .stop()
      .then(() => process.exit(0))
      .catch((error: unknown) => {
        console.error(
          'Worker shutdown failed:',
          error instanceof Error ? error.message : String(error),
        );
        process.exit(1);
      });
  });
}

// `pnpm db:migrate`: everything the database needs, as the owner (DATABASE_ADMIN_URL), then the application
// role's login from DATABASE_URL. Both come from the environment or the root `.env`.
import { installedModules } from '../installed';
import { migrateAll } from '../migrate';
import { createRegistry } from '../registry';

try {
  process.loadEnvFile(new URL('../../../../.env', import.meta.url));
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
}

const adminUrl = process.env.DATABASE_ADMIN_URL;
const appUrl = process.env.DATABASE_URL;
if (!adminUrl || !appUrl) {
  console.error(
    'DATABASE_ADMIN_URL and DATABASE_URL must be set. Copy .env.example to .env or export them.',
  );
  process.exit(1);
}

try {
  const report = await migrateAll({ adminUrl, appUrl, registry: createRegistry(installedModules) });
  const line = (label: string, items: string[]) =>
    `${label}: ${items.length > 0 ? items.join(', ') : 'up to date'}`;
  console.log(line('Migrations', report.migrations));
  console.log(line('Auth schema', report.auth));
  console.log(line('Job queues', report.queues));
} catch (error) {
  // The message only; the full error may carry connection details.
  console.error('Migration failed:', error instanceof Error ? error.message : String(error));
  process.exit(1);
}

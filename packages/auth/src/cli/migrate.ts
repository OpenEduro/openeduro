// `pnpm db:migrate` (second step): creates and updates the Better Auth tables in the `auth` schema.
import { migrateAuth } from '../migrate';
import { loadRootEnv } from './load-env';

loadRootEnv();
const adminUrl = process.env.DATABASE_ADMIN_URL;
if (!adminUrl) {
  console.error('DATABASE_ADMIN_URL must be set. Copy .env.example to .env or export it.');
  process.exit(1);
}

try {
  const changes = await migrateAuth({ adminUrl });
  console.log(
    changes.length > 0
      ? `Auth schema updated: ${changes.join(', ')}`
      : 'Auth schema is up to date.',
  );
} catch (error) {
  // The message only; the full error may carry connection details.
  console.error('Auth migration failed:', (error as Error).message);
  process.exit(1);
}

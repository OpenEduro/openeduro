// `pnpm db:migrate`: applies pending migrations with DATABASE_ADMIN_URL and lets the application role log in
// with the credentials from DATABASE_URL. Both come from the environment or the root `.env` (ADR 0008).
import { migrate } from '../migrate.js';

try {
  process.loadEnvFile(new URL('../../../../.env', import.meta.url));
} catch (error) {
  // No `.env` file is fine (rely on the environment); a malformed one is not.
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

const applied = await migrate({ adminUrl, appUrl });
console.log(
  applied.length > 0
    ? `Applied ${applied.length} migration(s): ${applied.join(', ')}`
    : 'Database is up to date.',
);

// `pnpm db:seed`: demo tenant "Akademia Anny" for local development.
import { authConfigFromEnv, createAuth, DEMO } from '@openeduro/auth';
import { connectApp } from '@openeduro/db';
import { createRegistry } from '@openeduro/platform';
import { installedModules } from '../installed';
import { seedAll } from '../seed';
import { loadRootEnv } from './load-env';

const REFUSAL =
  'pnpm db:seed creates a demo account with a published password; it only runs for a local app (BETTER_AUTH_URL on localhost, NODE_ENV not production).';
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

loadRootEnv();
if (process.env.NODE_ENV === 'production') {
  console.error(REFUSAL);
  process.exit(1);
}
const config = authConfigFromEnv();
if (!LOCAL_HOSTS.has(new URL(config.baseURL).hostname)) {
  console.error(REFUSAL);
  process.exit(1);
}

const auth = createAuth(config);
const orm = await connectApp({
  clientUrl: config.databaseUrl,
  entities: [...createRegistry(installedModules).entities],
});
try {
  const { created } = await seedAll(auth, orm);
  console.log(
    `${created ? 'Created' : 'Already present'}: ${DEMO.organization.name} — sign in as ${DEMO.email} / ${DEMO.password}`,
  );
} finally {
  await Promise.allSettled([auth.close(), orm.close(true)]);
}

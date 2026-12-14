// `pnpm db:seed`: demo tenant "Akademia Anny" for local development.
import { createAuth, DEMO } from '@openeduro/auth';
import { connectApp } from '@openeduro/db';
import { createRegistry } from '@openeduro/platform';
import { installedModules } from '../installed';
import { seedAll } from '../seed';
import { localAuthConfig } from './local-only';

const config = localAuthConfig();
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

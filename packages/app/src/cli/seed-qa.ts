// `pnpm db:seed:qa`: the data of the manual test cases (docs/test-cases/regression.md) on top of `pnpm db:seed`.
import { createAuth } from '@openeduro/auth';
import { connectApp } from '@openeduro/db';
import { createS3Storage, storageConfigFromEnv } from '@openeduro/files';
import { createEventBus, createRegistry, usageGate } from '@openeduro/platform';
import { installedModules } from '../installed';
import { QA, seedQa } from '../qa-seed';
import { localAuthConfig } from './local-only';

const config = localAuthConfig();
// Studio Bartka is a second platform: the open-source app allows one per installation, the QA data needs two.
const auth = createAuth({ ...config, organizationPolicy: () => true });
const registry = createRegistry(installedModules);
const orm = await connectApp({ clientUrl: config.databaseUrl, entities: [...registry.entities] });
const events = await createEventBus({ registry, databaseUrl: config.databaseUrl });
try {
  const { created } = await seedQa({
    auth,
    orm,
    events,
    storage: createS3Storage(storageConfigFromEnv()),
    usage: usageGate(registry),
  });
  console.log(
    created
      ? 'QA data created. Accounts (password ' + QA.password + '):'
      : 'QA data already present. Accounts (password ' + QA.password + '):',
  );
  for (const account of QA.accounts) {
    console.log(`  ${account.email.padEnd(24)} ${account.role} of ${account.platform}`);
  }
  console.log('Test cases: docs/test-cases/regression.md');
} finally {
  await Promise.allSettled([events.close(), auth.close(), orm.close(true)]);
}

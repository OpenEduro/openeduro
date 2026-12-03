// `pnpm --filter @openeduro/app e2e:reset-fresh <owner URL>`, run by scripts/ci/local.sh: drops the empty
// installation the onboarding e2e spec uses, so every run starts without a platform (the open-source app allows one
// per installation, ADR 0014). The URL is the one local.sh migrates with, so both reach the same server. It refuses
// any database whose name does not end in `_e2e_fresh`.
import { createOrm } from '@openeduro/db';

const url = process.argv[2] ?? '';
const database = URL.canParse(url) ? new URL(url).pathname.slice(1) : '';
if (!/^[a-z0-9_]+_e2e_fresh$/.test(database)) {
  console.error(
    'Usage: e2e:reset-fresh <postgres URL of a database ending in _e2e_fresh>; no other database is dropped.',
  );
  process.exit(1);
}
const admin = await createOrm({ clientUrl: url, dbName: 'postgres', entities: [] });
try {
  // The name passed the pattern above, so it is safe to quote into the statement.
  await admin.em.getConnection().execute(`drop database if exists "${database}" with (force)`);
  console.log(`Dropped ${database}`);
} finally {
  await admin.close(true);
}

// `pnpm db:migration <module-id> <Name>`: writes a module's next migration from its entities (ADR 0023). Every
// migration runs on a throwaway database of the test server (DATABASE_URL_TEST); MikroORM then says what is missing,
// including the forced RLS policy of a new tenant-scoped table. Review the file before committing it.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  createRegistry,
  migrateAll,
  renderMigration,
  schemaDrift,
  tablesOf,
} from '@openeduro/platform';
import {
  dropTestDatabase,
  testAppUrl,
  testDatabaseName,
  testDatabaseUrl,
  withDatabase,
} from '@openeduro/testing';
import { installedModules } from '../installed';
import { loadRootEnv } from './load-env';

loadRootEnv();

const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const NAME = /^[A-Z][A-Za-z0-9]*$/;

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const [moduleId, name] = process.argv.slice(2);
if (!moduleId || !name || !NAME.test(name)) {
  fail('Usage: pnpm db:migration <module-id> <Name>, e.g. pnpm db:migration courses CourseInit');
}
const module = installedModules.find((installed) => installed.id === moduleId);
if (!module) fail(`Module "${moduleId}" is not installed: add it to installedModules first.`);
const source = ['modules', 'packages']
  .map((base) => `${REPO_ROOT}${base}/${moduleId}/src`)
  .find((dir) => existsSync(dir));
if (!source) fail(`No source directory for module "${moduleId}" in modules/ or packages/.`);
const ownTables = new Set(module.entities.map((entity) => entity.meta.tableName));

/** UTC `YYYYMMDDHHMMSS`, which orders the module's migrations. */
const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);

const dbName = testDatabaseName();
const adminUrl = withDatabase(testDatabaseUrl(), dbName);
let statements: string[] = [];
let problem: string | undefined;
try {
  const registry = createRegistry(installedModules);
  await migrateAll({ adminUrl, appUrl: withDatabase(testAppUrl(), dbName), registry });
  statements = await schemaDrift({ adminUrl, registry });
} catch (error) {
  // The message only; the full error may carry connection details.
  problem = error instanceof Error ? error.message : String(error);
} finally {
  // Before any exit: `fail()` ends the process, which would skip this.
  await dropTestDatabase(dbName);
}
if (problem !== undefined) fail(`Could not compare the schema: ${problem}`);

if (statements.length === 0) {
  console.log('No changes: the migrations already match the entities.');
  process.exit(0);
}
// Another module's table, or a statement the generator cannot read, is written by hand.
const foreign = statements.filter((statement) => {
  const tables = tablesOf(statement);
  return !tables || tables.some((table) => !ownTables.has(table));
});
if (foreign.length > 0) {
  fail(
    `These changes are not only "${moduleId}"'s tables; write them by hand:\n${foreign.join(';\n')};`,
  );
}

const className = `Migration${stamp}${name}`;
const dir = `${source}/migrations`;
mkdirSync(dir, { recursive: true });
const file = `${dir}/${className}.ts`;
writeFileSync(file, renderMigration({ className, statements }));
execFileSync('pnpm', ['exec', 'prettier', '--write', file], { cwd: REPO_ROOT, stdio: 'ignore' });
console.log(`Wrote ${file.replace(REPO_ROOT, '')}`);
console.log(
  `Register it in the module's migrations: { name: '${className}', class: ${className} }`,
);

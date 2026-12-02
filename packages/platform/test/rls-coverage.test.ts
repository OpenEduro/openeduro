import { APP_ROLE, createOrm } from '@openeduro/db';
import { expectRlsCoverage } from '@openeduro/testing';
import { afterAll, describe, expect, it } from 'vitest';
import { installedModules } from '../src/index';
import {
  activityModule,
  doublePolicyModule,
  leakyModule,
  leakyViewModule,
  notesModule,
  permissiveModule,
} from './fixtures';
import { createPlatformTestDatabase, type PlatformTestDatabase } from './harness';

const opened: PlatformTestDatabase[] = [];

afterAll(async () => {
  await Promise.allSettled(opened.map((db) => db.drop()));
});

async function database(modules: Parameters<typeof createPlatformTestDatabase>[0]) {
  const db = await createPlatformTestDatabase(modules);
  opened.push(db);
  return db;
}

describe('RLS coverage (CLAUDE.md invariant 3)', () => {
  it('passes for the installed modules, the auth schema and the job queue', async () => {
    const db = await database(installedModules);

    await expect(expectRlsCoverage(db.adminUrl)).resolves.toBeUndefined();
  });

  it('passes for tenant-scoped module tables', async () => {
    const db = await database([notesModule, activityModule]);

    await expect(expectRlsCoverage(db.adminUrl)).resolves.toBeUndefined();
  });

  it('fails for a module table without forced RLS', async () => {
    const db = await database([leakyModule]);

    await expect(expectRlsCoverage(db.adminUrl)).rejects.toThrow(/public\.leaky_table/);
  });

  it('fails for a view, which bypasses the RLS of the table below it', async () => {
    const db = await database([notesModule, leakyViewModule]);

    await expect(expectRlsCoverage(db.adminUrl)).rejects.toThrow(/public\.notes_everything/);
  });

  it('fails for a forced RLS table whose policy does not check the tenant', async () => {
    const db = await database([permissiveModule]);

    await expect(expectRlsCoverage(db.adminUrl)).rejects.toThrow(/public\.permissive_table/);
  });

  it('fails when a permissive policy that ignores the tenant sits next to the tenant policy', async () => {
    const db = await database([doublePolicyModule]);

    await expect(expectRlsCoverage(db.adminUrl)).rejects.toThrow(/public\.double_policy/);
  });
});

describe('job queue grants (ADR 0010)', () => {
  it('lets the application role use jobs but never write pg-boss control tables', async () => {
    const db = await database([notesModule, activityModule]);
    const admin = await createOrm({ clientUrl: db.adminUrl, entities: [] });
    try {
      const rows = await admin.em.getConnection().execute<{ name: string; writable: boolean }[]>(
        `select c.relname as name,
                has_table_privilege(?, c.oid, 'INSERT, UPDATE, DELETE, TRUNCATE') as writable
           from pg_class c join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'pgboss' and c.relkind in ('r', 'p')`,
        [APP_ROLE],
      );
      const writable = rows.filter((row) => row.writable).map((row) => row.name);

      expect(writable).toContain('job');
      for (const control of ['bam', 'version', 'queue', 'schedule', 'subscription']) {
        expect(writable).not.toContain(control);
      }
    } finally {
      await admin.close(true);
    }
  });
});

it('keeps the list of installed open-source modules explicit', () => {
  expect(Array.isArray(installedModules)).toBe(true);
});

import { randomUUID } from 'node:crypto';
import { withTenant } from '@openeduro/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deleteTenantData } from '../src/index';
import { ActivityEntry, Note, activityModule, notesModule } from './fixtures';
import { createPlatformTestDatabase, type PlatformTestDatabase } from './harness';

let db: PlatformTestDatabase;

beforeAll(async () => {
  db = await createPlatformTestDatabase([notesModule, activityModule]);
});

afterAll(async () => {
  await db?.drop();
});

async function seed(tenantId: string): Promise<void> {
  await withTenant(db.orm, tenantId, async (em) => {
    em.create(Note, { tenantId, title: 'note' });
    em.create(ActivityEntry, { tenantId, message: 'entry' });
    await em.flush();
  });
}

async function rowsOf(tenantId: string): Promise<number> {
  return withTenant(
    db.orm,
    tenantId,
    async (em) => (await em.count(Note, {})) + (await em.count(ActivityEntry, {})),
  );
}

describe('deleteTenantData (platform deletion, ADR 0015)', () => {
  it("deletes every tenant-scoped row of every installed module, and only that tenant's", async () => {
    const leaving = randomUUID();
    const staying = randomUUID();
    await seed(leaving);
    await seed(staying);

    await withTenant(db.orm, leaving, (em) =>
      deleteTenantData({ em, tenantId: leaving }, db.registry),
    );

    expect(await rowsOf(leaving)).toBe(0);
    expect(await rowsOf(staying)).toBe(2);
  });
});

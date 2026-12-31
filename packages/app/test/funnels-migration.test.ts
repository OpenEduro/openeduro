import { randomUUID } from 'node:crypto';
import { createOrm, withTenant } from '@openeduro/db';
import { funnelsModule, getFunnel, type FunnelServices } from '@openeduro/funnels';
import { migrateAll } from '@openeduro/platform';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createPlatformTestDatabase, type PlatformTestDatabase } from './harness';

// ADR 0054: funnels made while a funnel had one item to enter by work the same after the update.

const now = funnelsModule({ services: () => Promise.resolve({} as FunnelServices) });
const before = { ...now, migrations: now.migrations?.slice(0, 1) ?? [] };
let db: PlatformTestDatabase;

beforeAll(async () => {
  db = await createPlatformTestDatabase([before]);
});
afterAll(async () => {
  await db?.drop();
});

it('keeps the entry of drafts and published funnels', async () => {
  const [tenantId, mine, empty, version, item] = Array.from({ length: 5 }, () => randomUUID());
  const draft = (entry: object) =>
    JSON.stringify({ entry, goal: null, start: null, steps: [] }).replaceAll("'", "''");
  const owner = await createOrm({ clientUrl: db.adminUrl, entities: [] });
  try {
    const old = draft({ item: { kind: 'course', id: item }, includeAdded: true });
    for (const query of [
      `set app.tenant_id = '${tenantId}'`,
      `insert into funnel (id, tenant_id, name, search_key, draft, revision, draft_saved_at, entry_item_kind, entry_item_id)
       values ('${mine}', '${tenantId}', 'A', 'a', '${old}', 1, now(), 'course', '${item}'),
              ('${empty}', '${tenantId}', 'B', 'b', '${draft({ item: null, includeAdded: false })}', 0, now(), null, null)`,
      `insert into funnel_version (id, tenant_id, funnel_id, number, definition, created_at)
       values ('${version}', '${tenantId}', '${mine}', 1, '${old}', now())`,
    ]) {
      await owner.em.getConnection().execute(query);
    }
  } finally {
    await owner.close(true);
  }

  await migrateAll({
    adminUrl: db.adminUrl,
    appUrl: db.appUrl,
    registry: { ...db.registry, migrations: now.migrations ?? [] },
  });

  await withTenant(db.orm, tenantId as string, async (em) => {
    const context = { em, tenantId: tenantId as string };
    const items = [{ kind: 'course', id: item }];
    expect((await getFunnel(context, mine as string))?.draft.entry).toEqual({
      kind: 'items',
      items,
      includeAdded: true,
    });
    expect((await getFunnel(context, empty as string))?.draft.entry).toEqual({
      kind: 'items',
      items: [],
      includeAdded: false,
    });
    const [row] = await em.execute<{ keys: string[]; definition: { entry: object } }[]>(
      `select f.entry_keys as keys, v.definition from funnel f join funnel_version v on v.funnel_id = f.id`,
    );
    expect(row?.keys).toEqual([`course:${item}`]);
    expect(row?.definition.entry).toEqual({ kind: 'items', items, includeAdded: true });
  });
});

import { randomUUID } from 'node:crypto';
import { withTenant } from '@openeduro/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { defineModule, searchModules, type ModuleInput } from '../src/index';
import { Note, activityModule, notesModule } from './fixtures';
import { createPlatformTestDatabase, type PlatformTestDatabase } from './harness';

// PLAN 1.7 follow-up: modules add their results to the panel's search (`/admin/search`) through `search` in
// `defineModule` (ADR 0023). The web app turns a hit's module and kind into a link.

let db: PlatformTestDatabase;
const anna = randomUUID();
const other = randomUUID();

beforeAll(async () => {
  db = await createPlatformTestDatabase([notesModule, activityModule]);
  for (const [tenantId, titles] of [
    [anna, ['Alpha plan', 'Alpine trip', 'Beta', '100% done']],
    [other, ['Alpha secret']],
  ] as const) {
    await withTenant(db.orm, tenantId, async (em) => {
      for (const title of titles) em.create(Note, { tenantId, title });
      await em.flush();
    });
  }
});

afterAll(async () => {
  await db?.drop();
});

const search = (tenantId: string, query: string, limit = 10) =>
  withTenant(db.orm, tenantId, (em) =>
    searchModules(db.registry, { em, tenantId }, query, { limit }),
  );

describe('module search (ADR 0023)', () => {
  it("returns each searchable module's hits for the transaction's tenant only", async () => {
    const results = await search(anna, 'alp');

    expect(results).toEqual([
      {
        moduleId: 'notes',
        hits: [
          { kind: 'note', id: expect.any(String), title: 'Alpha plan' },
          { kind: 'note', id: expect.any(String), title: 'Alpine trip' },
        ],
      },
    ]);
  });

  it('caps the hits of each module at the limit', async () => {
    const [notes] = await search(anna, 'alp', 1);

    expect(notes?.hits).toHaveLength(1);
  });

  it('leaves out modules with no hits, and asks nothing for a blank query', async () => {
    expect(await search(anna, 'nothing like this')).toEqual([]);
    expect(await search(anna, '   ')).toEqual([]);
  });

  it('takes the query as text, not as a pattern', async () => {
    const [notes] = await search(anna, '%');

    expect(notes?.hits.map((hit) => hit.title)).toEqual(['100% done']);
  });

  it("refuses to search outside the tenant's transaction", async () => {
    const em = db.orm.em.fork();

    await expect(
      searchModules(db.registry, { em, tenantId: anna }, 'alp', { limit: 10 }),
    ).rejects.toThrow(/withTenant/);
  });

  it('refuses a search that is not a function', () => {
    expect(() =>
      defineModule({
        id: 'broken',
        version: '1.0.0',
        search: 'nope',
      } as unknown as ModuleInput),
    ).toThrow(TypeError);
  });
});

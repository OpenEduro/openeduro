import { randomUUID } from 'node:crypto';
import { createOrm, withTenant } from '@openeduro/db';
import { StoredFile } from '@openeduro/files';
import { createRegistry, usageGate } from '@openeduro/platform';
import { createTestDatabase, testDatabaseUrl, type TestDatabase } from '@openeduro/testing';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { Page, PageImage, PageVersion, createPage, listPages } from '../src/index';
import { Migration20261230170000ProductsAddress } from '../src/migrations/Migration20261230170000ProductsAddress';

let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase({ entities: [Page, PageVersion, PageImage, StoredFile] });
});
afterAll(async () => {
  await db?.drop();
});

it('moves pages from under /products, where products have their pages now (ADR 0041)', async () => {
  const tenantId = randomUUID();
  const usage = usageGate(createRegistry([]));
  const paths = ['/produkty', '/products-lista', '/a', '/b'];
  const ids = await withTenant(db.orm, tenantId, async (em) => {
    const created: string[] = [];
    for (const path of paths) {
      created.push(
        await createPage({ em, tenantId }, usage, {
          name: `Strona ${path}`,
          path,
          template: 'blank',
          language: 'pl',
        }),
      );
    }
    return created;
  });
  const owner = await createOrm({
    clientUrl: testDatabaseUrl(),
    dbName: db.dbName,
    entities: [],
  });
  const admin = owner.em.getConnection();
  try {
    await admin.execute(
      `update page set path = case when path = '/a' then '/products' else '/products/ebook' end where path in ('/a', '/b')`,
    );
    const sql: string[] = [];
    const migration = { addSql: (statement: string) => sql.push(statement) };
    Migration20261230170000ProductsAddress.prototype.up.call(migration as never);
    for (const statement of sql) await admin.execute(statement);
  } finally {
    await owner.close(true);
  }

  const { pages } = await withTenant(db.orm, tenantId, (em) =>
    listPages({ em, tenantId }, { page: 1, pageSize: 20 }),
  );
  expect(pages.map((page) => page.path).sort()).toEqual(
    [
      '/produkty',
      '/products-lista',
      `/products-${ids[2]?.slice(0, 8)}`,
      `/products-${ids[3]?.slice(0, 8)}`,
    ].sort(),
  );
});

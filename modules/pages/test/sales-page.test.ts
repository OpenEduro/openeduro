import { randomUUID } from 'node:crypto';
import { withTenant } from '@openeduro/db';
import { StoredFile } from '@openeduro/files';
import { createRegistry, usageGate, type TenantContext } from '@openeduro/platform';
import { createTestDatabase, type TestDatabase } from '@openeduro/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  Page,
  PageImage,
  PageTheme,
  PageVersion,
  createPage,
  exportPages,
  getPage,
  getPublishedPage,
  listItemPages,
  publishPage,
  unpublishPage,
  updatePageSettings,
} from '../src/index';

// ADR 0043: a page that sells one course or product. The module keeps only the item's kind and id.

let db: TestDatabase;
const usage = usageGate(createRegistry([]));

beforeAll(async () => {
  db = await createTestDatabase({
    entities: [Page, PageVersion, PageImage, PageTheme, StoredFile],
  });
});
afterAll(async () => {
  await db?.drop();
});

const inTenant = <T>(tenantId: string, work: (ctx: TenantContext) => Promise<T>) =>
  withTenant(db.orm, tenantId, (em) => work({ em, tenantId }));
const course = () => ({ kind: 'course' as const, id: randomUUID() });
const salesPage = (path: string, item: ReturnType<typeof course> | null = null) => ({
  name: 'Strona',
  path,
  template: 'sales' as const,
  language: 'pl' as const,
  item,
  itemTitle: 'Kurs o nawykach',
});

describe('a sales page (ADR 0043)', () => {
  it('starts from the template with the title, the program and the purchase of its item', async () => {
    const tenant = randomUUID();
    const item = course();
    const page = await inTenant(tenant, async (ctx) =>
      getPage(ctx, await createPage(ctx, usage, salesPage('/nawyki', item))),
    );
    expect(page?.item).toEqual(item);
    const draft = JSON.stringify(page?.draft);
    expect(draft).toContain('"text":"Kurs o nawykach"');
    expect(draft).toContain('"type":"Offer"');
    expect(draft).toContain('"type":"Program"');
    expect(draft).toContain('"href":"#Offer-main"');
  });

  it('leaves the blocks of an item out of a page without one', async () => {
    const page = await inTenant(randomUUID(), async (ctx) =>
      getPage(ctx, await createPage(ctx, usage, salesPage('/bez-kursu'))),
    );
    expect(page?.item).toBeNull();
    expect(JSON.stringify(page?.draft)).not.toMatch(/"type":"(Offer|Program)"|Kurs o nawykach/);
  });

  it('allows one page per item, on each platform', async () => {
    const tenant = randomUUID();
    const item = course();
    await inTenant(tenant, (ctx) => createPage(ctx, usage, salesPage('/a', item)));
    await expect(
      inTenant(tenant, (ctx) => createPage(ctx, usage, salesPage('/b', item))),
    ).rejects.toMatchObject({ code: 'item-taken' });
    const other = await inTenant(tenant, (ctx) => createPage(ctx, usage, salesPage('/b')));
    await expect(
      inTenant(tenant, (ctx) =>
        updatePageSettings(ctx, other, { name: 'Strona B', path: '/b', item }),
      ),
    ).rejects.toMatchObject({ code: 'item-taken' });
    await expect(
      inTenant(randomUUID(), (ctx) => createPage(ctx, usage, salesPage('/a', item))),
    ).resolves.toEqual(expect.any(String));
  });

  it('names the item, not the address, when two pages race for one item', async () => {
    const tenant = randomUUID();
    const item = course();
    const results = await Promise.allSettled(
      ['/x', '/y'].map((path) =>
        inTenant(tenant, (ctx) => createPage(ctx, usage, salesPage(path, item))),
      ),
    );
    const refused = results.filter((result) => result.status === 'rejected');
    expect(refused).toHaveLength(1);
    expect(refused[0]?.reason).toMatchObject({ code: 'item-taken' });
  });

  it('changes the item in the settings, and keeps it when they do not name one', async () => {
    const tenant = randomUUID();
    const item = course();
    const id = await inTenant(tenant, (ctx) => createPage(ctx, usage, salesPage('/a', item)));
    const itemAfter = async (settings: { item?: ReturnType<typeof course> | null }) => {
      await inTenant(tenant, (ctx) =>
        updatePageSettings(ctx, id, { name: 'Strona', path: '/a', ...settings }),
      );
      return (await inTenant(tenant, (ctx) => getPage(ctx, id)))?.item;
    };
    expect(await itemAfter({})).toEqual(item);
    const next = course();
    expect(await itemAfter({ item: next })).toEqual(next);
    expect(await itemAfter({ item: null })).toBeNull();
  });

  it('lists the item’s page only while it is published, and only on its platform', async () => {
    const tenant = randomUUID();
    const item = course();
    const list = (of = tenant) => inTenant(of, (ctx) => listItemPages(ctx));
    const id = await inTenant(tenant, (ctx) => createPage(ctx, usage, salesPage('/a', item)));
    expect(await list()).toEqual([]);
    await inTenant(tenant, (ctx) => publishPage(ctx, id));
    expect(await list()).toEqual([{ ...item, path: '/a' }]);
    expect(await list(randomUUID())).toEqual([]);
    expect((await inTenant(tenant, (ctx) => getPublishedPage(ctx, '/a')))?.item).toEqual(item);
    expect((await inTenant(tenant, (ctx) => exportPages(ctx)))[0]?.item).toEqual(item);
    await inTenant(tenant, (ctx) => unpublishPage(ctx, id));
    expect(await list()).toEqual([]);
  });
});

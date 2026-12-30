import { randomUUID } from 'node:crypto';
import { withTenant } from '@openeduro/db';
import { StoredFile, fileDiscarded } from '@openeduro/files';
import {
  createRegistry,
  usageGate,
  UsageLimitReached,
  type EventBus,
  type TenantContext,
} from '@openeduro/platform';
import { refusingUsageGate } from '@openeduro/platform/testing';
import { createTestDatabase, expectTenantIsolation, type TestDatabase } from '@openeduro/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import {
  Page,
  PageError,
  PageImage,
  PageTheme,
  PageVersion,
  PAGE_VERSIONS_KEPT,
  attachPageImage,
  createPage,
  deletePage,
  exportPages,
  getPage,
  getPageTheme,
  getPublishedPage,
  listPageVersions,
  listPages,
  listPublishedPages,
  publishPage,
  restorePageVersion,
  savePageDraft,
  savePageTheme,
  searchPages,
  unpublishPage,
  updatePageSettings,
} from '../src/index';

let db: TestDatabase;
// The open-source app: no provider, so the gate allows everything (ADR 0018).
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

/** Records emitted events instead of queueing them. */
function recordingBus(): EventBus & { emitted: { name: string; payload: unknown }[] } {
  const emitted: { name: string; payload: unknown }[] = [];
  return {
    emitted,
    emit: (_context, event, payload) => {
      emitted.push({ name: event.name, payload });
      return Promise.resolve();
    },
    close: () => Promise.resolve(),
  };
}

const newPage = (name: string, path: string, template: 'blank' | 'sales' | 'about' = 'blank') =>
  ({ name, path, template, language: 'pl' }) as const;

const heading = (id: string, text: string) => ({
  type: 'Heading',
  props: {
    id,
    text,
    level: 'h1',
    styles: { desktop: { normal: { color: { token: 'primary' } } } },
  },
});
const documentWith = (...content: unknown[]) => ({ root: { props: { title: 'Strona' } }, content });
const image = (id: string, fileId: string) => ({
  type: 'Image',
  props: { id, image: { fileId, width: 1, height: 1 }, alt: 'Zdjęcie', decorative: false },
});

/** A ready page image in the files module's table, as an upload leaves it. */
async function storedImage(tenantId: string, width = 1200, height = 800): Promise<string> {
  return inTenant(tenantId, async ({ em }) => {
    const file = em.create(StoredFile, {
      tenantId,
      purpose: 'image',
      name: 'zdjecie.jpg',
      contentType: 'image/jpeg',
      size: 1000,
      status: 'ready',
      width,
      height,
    });
    await em.flush();
    return file.id;
  });
}

async function pageIn(tenantId: string, path: string, template: 'blank' | 'sales' = 'blank') {
  return inTenant(tenantId, (ctx) => createPage(ctx, usage, newPage('Strona', path, template)));
}

describe('pages (PLAN 4, ADR 0027)', () => {
  it('creates a page from a template in the platform’s language, as a draft', async () => {
    const tenant = randomUUID();
    const id = await inTenant(tenant, (ctx) =>
      createPage(ctx, usage, newPage('Pewność siebie', 'kursy/pewnosc-siebie', 'sales')),
    );

    const page = await inTenant(tenant, (ctx) => getPage(ctx, id));
    expect(page).toMatchObject({
      id,
      name: 'Pewność siebie',
      path: '/kursy/pewnosc-siebie',
      status: 'draft',
      revision: 0,
      published: null,
    });
    expect(page?.draft.root.props.title).toBe('Pewność siebie');
    expect(JSON.stringify(page?.draft)).toContain('Dołącz teraz');
  });

  it('takes a name whose letters decompose into more characters for search (Hangul)', async () => {
    const tenant = randomUUID();
    const name = '한'.repeat(60);
    const id = await inTenant(tenant, (ctx) => createPage(ctx, usage, newPage(name, '/hangul')));
    expect((await inTenant(tenant, (ctx) => getPage(ctx, id)))?.name).toBe(name);
    await inTenant(tenant, (ctx) =>
      updatePageSettings(ctx, id, { name: '글'.repeat(120), path: '/hangul' }),
    );
  });

  it('asks the usage gate before creating, and creates nothing when it refuses', async () => {
    const tenant = randomUUID();
    await expect(
      inTenant(tenant, (ctx) =>
        createPage(ctx, refusingUsageGate({ used: 50, limit: 50 }), newPage('Strona', '/a')),
      ),
    ).rejects.toBeInstanceOf(UsageLimitReached);
    expect(await inTenant(tenant, (ctx) => listPages(ctx, { page: 1, pageSize: 10 }))).toEqual({
      pages: [],
      total: 0,
    });
  });

  it('refuses a taken, reserved or malformed address and a short name', async () => {
    const tenant = randomUUID();
    await pageIn(tenant, '/o-mnie');
    await expect(pageIn(tenant, 'o-mnie/')).rejects.toMatchObject({ code: 'path-taken' });
    for (const path of ['/admin', '/courses/x', '/O-mnie', '/a/b/c/d', '']) {
      await expect(pageIn(tenant, path)).rejects.toBeInstanceOf(ZodError);
    }
    await expect(
      inTenant(tenant, (ctx) => createPage(ctx, usage, newPage('x', '/x'))),
    ).rejects.toBeInstanceOf(ZodError);
    // Another platform may use the same address.
    await expect(pageIn(randomUUID(), '/o-mnie')).resolves.toBeTypeOf('string');
  });

  it('saves the draft with the revision the editor loaded, refusing a stale one', async () => {
    const tenant = randomUUID();
    const id = await pageIn(tenant, '/a');

    const saved = await inTenant(tenant, (ctx) =>
      savePageDraft(ctx, id, { revision: 0, document: documentWith(heading('H-1', 'Cześć')) }),
    );
    expect(saved.revision).toBe(1);
    expect(saved.savedAt).toBeInstanceOf(Date);
    await expect(
      inTenant(tenant, (ctx) => savePageDraft(ctx, id, { revision: 0, document: documentWith() })),
    ).rejects.toMatchObject({ code: 'conflict' });
    const page = await inTenant(tenant, (ctx) => getPage(ctx, id));
    expect(page?.revision).toBe(1);
    expect(page?.draft.content[0]?.props.text).toBe('Cześć');
  });

  it('refuses a document that fails the check, saying where', async () => {
    const tenant = randomUUID();
    const id = await pageIn(tenant, '/a');
    const refused = await inTenant(tenant, (ctx) =>
      savePageDraft(ctx, id, {
        revision: 0,
        document: documentWith({ type: 'constructor', props: { id: 'x' } }),
      }),
    ).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(PageError);
    expect(refused).toMatchObject({
      code: 'invalid-document',
      problems: [{ path: 'content.0', reason: 'unknown-block' }],
    });
  });

  it('shows only images uploaded for the page, at the size their file has', async () => {
    const tenant = randomUUID();
    const id = await pageIn(tenant, '/a');
    const other = await pageIn(tenant, '/b');
    const fileId = await storedImage(tenant, 1200, 800);
    const foreign = await storedImage(tenant);

    await inTenant(tenant, (ctx) => attachPageImage(ctx, id, fileId));
    await inTenant(tenant, (ctx) => attachPageImage(ctx, other, foreign));
    await inTenant(tenant, (ctx) =>
      savePageDraft(ctx, id, { revision: 0, document: documentWith(image('I-1', fileId)) }),
    );
    const page = await inTenant(tenant, (ctx) => getPage(ctx, id));
    expect(page?.draft.content[0]?.props.image).toEqual({ fileId, width: 1200, height: 800 });

    // Another page's image, or a file that is no page image, is refused.
    for (const refused of [foreign, randomUUID()]) {
      await expect(
        inTenant(tenant, (ctx) =>
          savePageDraft(ctx, id, { revision: 1, document: documentWith(image('I-1', refused)) }),
        ),
      ).rejects.toMatchObject({ code: 'invalid-image' });
    }
    await expect(
      inTenant(tenant, (ctx) => attachPageImage(ctx, id, randomUUID())),
    ).rejects.toMatchObject({ code: 'invalid-image' });
  });

  it('publishes the draft as a version with its stylesheet compiled, served by its address', async () => {
    const tenant = randomUUID();
    const id = await pageIn(tenant, '/oferta');
    await inTenant(tenant, (ctx) =>
      savePageDraft(ctx, id, { revision: 0, document: documentWith(heading('H-1', 'Pierwsza')) }),
    );

    const first = await inTenant(tenant, (ctx) => publishPage(ctx, id));
    expect(first).toMatchObject({ number: 1, revision: 1 });
    const served = await inTenant(tenant, (ctx) => getPublishedPage(ctx, '/oferta'));
    expect(served).toMatchObject({ id, name: 'Strona', path: '/oferta' });
    expect(served?.document.content[0]?.props.text).toBe('Pierwsza');
    expect(served?.css).toContain('[data-oe-id="H-1"]{color:var(--primary)}');
    expect((await inTenant(tenant, (ctx) => getPage(ctx, id)))?.status).toBe('published');

    // A saved change waits for the next publication.
    await inTenant(tenant, (ctx) =>
      savePageDraft(ctx, id, { revision: 1, document: documentWith(heading('H-1', 'Druga')) }),
    );
    expect((await inTenant(tenant, (ctx) => getPage(ctx, id)))?.status).toBe('changed');
    const still = await inTenant(tenant, (ctx) => getPublishedPage(ctx, '/oferta'));
    expect(still?.document.content[0]?.props.text).toBe('Pierwsza');

    await inTenant(tenant, (ctx) => publishPage(ctx, id));
    const versions = await inTenant(tenant, (ctx) => listPageVersions(ctx, id));
    expect(versions.map(({ number, live }) => ({ number, live }))).toEqual([
      { number: 2, live: true },
      { number: 1, live: false },
    ]);
    expect(await inTenant(tenant, (ctx) => getPublishedPage(ctx, '/nie-ma'))).toBeNull();
  });

  it(`keeps the newest ${PAGE_VERSIONS_KEPT} versions`, async () => {
    const tenant = randomUUID();
    const id = await pageIn(tenant, '/a');
    for (let index = 0; index < PAGE_VERSIONS_KEPT + 2; index += 1) {
      await inTenant(tenant, async (ctx) => {
        await savePageDraft(ctx, id, {
          revision: index,
          document: documentWith(heading('H-1', `${index}`)),
        });
        await publishPage(ctx, id);
      });
    }
    const versions = await inTenant(tenant, (ctx) => listPageVersions(ctx, id));
    expect(versions).toHaveLength(PAGE_VERSIONS_KEPT);
    expect(versions[0]?.number).toBe(PAGE_VERSIONS_KEPT + 2);
    expect(versions.at(-1)?.number).toBe(3);
  });

  it('publishes an unchanged draft only once', async () => {
    const tenant = randomUUID();
    const id = await pageIn(tenant, '/a');
    const first = await inTenant(tenant, (ctx) => publishPage(ctx, id));
    const again = await inTenant(tenant, (ctx) => publishPage(ctx, id));
    expect(again).toEqual(first);
    expect(await inTenant(tenant, (ctx) => listPageVersions(ctx, id))).toHaveLength(1);
  });

  it('unpublishes a page: its address serves nothing and the sitemap leaves it out', async () => {
    const tenant = randomUUID();
    const id = await pageIn(tenant, '/a');
    const hidden = await pageIn(tenant, '/b');
    await inTenant(tenant, (ctx) =>
      savePageDraft(ctx, hidden, {
        revision: 0,
        document: { root: { props: { title: 'b', noindex: true } }, content: [] },
      }),
    );
    await inTenant(tenant, (ctx) => publishPage(ctx, id));
    await inTenant(tenant, (ctx) => publishPage(ctx, hidden));
    const listed = await inTenant(tenant, (ctx) => listPublishedPages(ctx));
    expect(listed.map(({ path, noindex }) => ({ path, noindex }))).toEqual([
      { path: '/a', noindex: false },
      { path: '/b', noindex: true },
    ]);

    await inTenant(tenant, (ctx) => unpublishPage(ctx, id));
    expect(await inTenant(tenant, (ctx) => getPublishedPage(ctx, '/a'))).toBeNull();
    expect((await inTenant(tenant, (ctx) => getPage(ctx, id)))?.status).toBe('draft');
    const left = await inTenant(tenant, (ctx) => listPublishedPages(ctx));
    expect(left.map(({ path }) => path)).toEqual(['/b']);
  });

  it('restores a version into the draft, refusing a stale editor', async () => {
    const tenant = randomUUID();
    const id = await pageIn(tenant, '/a');
    await inTenant(tenant, (ctx) =>
      savePageDraft(ctx, id, { revision: 0, document: documentWith(heading('H-1', 'Stara')) }),
    );
    await inTenant(tenant, (ctx) => publishPage(ctx, id));
    await inTenant(tenant, (ctx) =>
      savePageDraft(ctx, id, { revision: 1, document: documentWith(heading('H-1', 'Nowa')) }),
    );
    const [version] = await inTenant(tenant, (ctx) => listPageVersions(ctx, id));
    const versionId = version?.id ?? '';

    await expect(
      inTenant(tenant, (ctx) => restorePageVersion(ctx, id, versionId, 1)),
    ).rejects.toMatchObject({ code: 'conflict' });
    const restored = await inTenant(tenant, (ctx) => restorePageVersion(ctx, id, versionId, 2));
    expect(restored.revision).toBe(3);
    const page = await inTenant(tenant, (ctx) => getPage(ctx, id));
    expect(page?.draft.content[0]?.props.text).toBe('Stara');
    await expect(
      inTenant(tenant, (ctx) => restorePageVersion(ctx, id, randomUUID(), 3)),
    ).rejects.toMatchObject({ code: 'not-found' });
  });

  it('renames a page and moves it to another free address, published or not', async () => {
    const tenant = randomUUID();
    const id = await pageIn(tenant, '/a');
    await pageIn(tenant, '/zajete');
    await inTenant(tenant, (ctx) => publishPage(ctx, id));

    await inTenant(tenant, (ctx) =>
      updatePageSettings(ctx, id, { name: 'Nowa nazwa', path: '/nowy' }),
    );
    expect(await inTenant(tenant, (ctx) => getPublishedPage(ctx, '/a'))).toBeNull();
    expect(await inTenant(tenant, (ctx) => getPublishedPage(ctx, '/nowy'))).toMatchObject({
      name: 'Nowa nazwa',
    });
    await expect(
      inTenant(tenant, (ctx) => updatePageSettings(ctx, id, { name: 'x y', path: '/zajete' })),
    ).rejects.toMatchObject({ code: 'path-taken' });
  });

  it('deletes a page with its versions, releasing the images no other page shows', async () => {
    const tenant = randomUUID();
    const id = await pageIn(tenant, '/a');
    const other = await pageIn(tenant, '/b');
    const own = await storedImage(tenant);
    const shared = await storedImage(tenant);
    await inTenant(tenant, async (ctx) => {
      await attachPageImage(ctx, id, own);
      await attachPageImage(ctx, id, shared);
      await attachPageImage(ctx, other, shared);
      await publishPage(ctx, id);
    });
    const bus = recordingBus();

    await inTenant(tenant, (ctx) => deletePage(ctx, bus, id));

    expect(await inTenant(tenant, (ctx) => getPage(ctx, id))).toBeNull();
    expect(bus.emitted).toEqual([{ name: fileDiscarded.name, payload: { fileId: own } }]);
    const left = await inTenant(tenant, async ({ em }) => ({
      versions: await em.count(PageVersion, {}),
      images: await em.count(PageImage, {}),
    }));
    expect(left).toEqual({ versions: 0, images: 1 });
    await expect(inTenant(tenant, (ctx) => deletePage(ctx, bus, id))).rejects.toMatchObject({
      code: 'not-found',
    });
  });

  it('lists pages by name or address without case or diacritics, a page at a time, with their status', async () => {
    const tenant = randomUUID();
    const names = ['Łódź', 'Asertywność', 'Ebook', 'Regulamin'];
    const ids = await inTenant(tenant, async (ctx) => {
      const created: string[] = [];
      for (const [index, name] of names.entries()) {
        created.push(await createPage(ctx, usage, newPage(name, `/p${index}`)));
      }
      return created;
    });
    await inTenant(tenant, (ctx) => publishPage(ctx, ids[2] ?? ''));

    const first = await inTenant(tenant, (ctx) => listPages(ctx, { page: 1, pageSize: 2 }));
    expect(first.total).toBe(4);
    expect(first.pages.map(({ name }) => name)).toEqual(['Asertywność', 'Ebook']);
    expect(first.pages[1]).toMatchObject({ path: '/p2', status: 'published' });
    const found = await inTenant(tenant, (ctx) =>
      listPages(ctx, { query: 'lodz', page: 1, pageSize: 10 }),
    );
    expect(found.pages.map(({ name }) => name)).toEqual(['Łódź']);
    const byPath = await inTenant(tenant, (ctx) =>
      listPages(ctx, { query: '/p3', page: 1, pageSize: 10 }),
    );
    expect(byPath.pages.map(({ name }) => name)).toEqual(['Regulamin']);
    expect(await inTenant(tenant, (ctx) => searchPages(ctx, 'ebo', { limit: 5 }))).toEqual([
      { kind: 'page', id: ids[2], title: 'Ebook' },
    ]);
  });

  it('exports every page with its draft and published versions', async () => {
    const tenant = randomUUID();
    const id = await pageIn(tenant, '/a');
    await inTenant(tenant, (ctx) => publishPage(ctx, id));

    const exported = await inTenant(tenant, (ctx) => exportPages(ctx));
    expect(exported).toEqual([
      expect.objectContaining({
        id,
        name: 'Strona',
        path: '/a',
        status: 'published',
        versions: [expect.objectContaining({ number: 1 })],
      }),
    ]);
    expect(exported[0]?.draft).toEqual(exported[0]?.versions[0]?.document);
  });

  it('never reaches another platform’s pages', async () => {
    const anna = randomUUID();
    const bob = randomUUID();
    const id = await pageIn(anna, '/a');
    await inTenant(anna, (ctx) => publishPage(ctx, id));

    await inTenant(bob, async (ctx) => {
      expect(await getPage(ctx, id)).toBeNull();
      expect(await getPublishedPage(ctx, '/a')).toBeNull();
      await expect(
        savePageDraft(ctx, id, { revision: 1, document: documentWith() }),
      ).rejects.toMatchObject({ code: 'not-found' });
      await expect(publishPage(ctx, id)).rejects.toMatchObject({ code: 'not-found' });
      await expect(getPage(ctx, 'not-a-uuid')).resolves.toBeNull();
    });

    const owner = randomUUID();
    const parent = await pageIn(owner, '/rodzic');
    await expectTenantIsolation({
      orm: db.orm,
      entity: Page,
      makeData: () => ({
        name: 'Izolacja',
        searchKey: 'izolacja',
        path: `/izolacja-${randomUUID().slice(0, 8)}`,
        draft: { root: { props: {} }, content: [] },
        revision: 0,
        draftSavedAt: new Date(),
      }),
    });
    await expectTenantIsolation({
      orm: db.orm,
      entity: PageVersion,
      owner,
      makeData: () => ({
        page: parent,
        number: Math.floor(Math.random() * 1_000_000),
        document: { root: { props: {} }, content: [] },
        css: '',
      }),
    });
    await expectTenantIsolation({
      orm: db.orm,
      entity: PageImage,
      owner,
      makeData: () => ({ page: parent, fileId: randomUUID() }),
    });
  });
});

describe('the platform’s theme (ADR 0040)', () => {
  it('is Default until one is chosen, and the last choice stays', async () => {
    const tenant = randomUUID();
    expect(await inTenant(tenant, getPageTheme)).toBe('default');
    await inTenant(tenant, (ctx) => savePageTheme(ctx, { theme: 'warm' }));
    expect(await inTenant(tenant, getPageTheme)).toBe('warm');
    await inTenant(tenant, (ctx) => savePageTheme(ctx, { theme: 'minimal' }));
    expect(await inTenant(tenant, getPageTheme)).toBe('minimal');
    expect(await inTenant(randomUUID(), getPageTheme)).toBe('default');
  });

  it('refuses a theme that is not installed', async () => {
    const tenant = randomUUID();
    await expect(
      inTenant(tenant, (ctx) => savePageTheme(ctx, { theme: 'constructor' })),
    ).rejects.toThrow(ZodError);
    expect(await inTenant(tenant, getPageTheme)).toBe('default');
  });

  it('gives Default for a stored theme that was uninstalled', async () => {
    const tenant = randomUUID();
    await inTenant(tenant, async ({ em, tenantId }) => {
      em.create(PageTheme, { tenantId, theme: 'gone' });
      await em.flush();
    });
    expect(await inTenant(tenant, getPageTheme)).toBe('default');
  });

  it('is isolated between platforms', async () => {
    await expectTenantIsolation({
      orm: db.orm,
      entity: PageTheme,
      makeData: () => ({ theme: 'warm' }),
    });
  });
});

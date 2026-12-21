import { randomUUID } from 'node:crypto';
import { fileDiscarded } from '@openeduro/files';
import type { TenantContext } from '@openeduro/platform';
import { refusingUsageGate } from '@openeduro/platform/testing';
import { UsageLimitReached } from '@openeduro/platform';
import { expectTenantIsolation } from '@openeduro/testing';
import { describe, expect, it } from 'vitest';
import {
  CatalogView,
  ProductError,
  addProductFile,
  archiveProduct,
  deleteCatalogView,
  deleteProduct,
  duplicateProduct,
  followProductPurchase,
  freeProductSlug,
  getProduct,
  grantProductAccess,
  listCatalogViews,
  listProducts,
  lockBundles,
  productAccessGranted,
  productBuyers,
  productSale,
  removeProductFile,
  requestFreeClaim,
  resendProductAccess,
  restoreProduct,
  revokeProductAccess,
  saveCatalogView,
  setBundleItems,
  setProductCover,
  setProductStatus,
  updateProduct,
  type ProductInput,
} from '../src/index';
import {
  PLN,
  course,
  product,
  productsDatabase,
  recordingBus,
  storedFile,
  uniqueSlug,
  usage,
} from './harness';

// ADR 0035: the products panel as a workspace.

const { orm, inTenant } = productsDatabase();

const NOW = new Date('2027-03-02T12:00:00Z');
const HOUR = 60 * 60 * 1000;
const at = (hours: number) => new Date(NOW.getTime() + hours * HOUR);

const codeOf = (work: Promise<unknown>) =>
  work.then(
    () => 'resolved',
    (error: unknown) => (error instanceof ProductError ? error.code : error),
  );

const form = (slug: string, fields: Partial<ProductInput> = {}): ProductInput => ({
  title: 'Ebook: 30 dni nawyków',
  slug,
  description: 'Codzienne małe kroki.',
  price: PLN(5900),
  leadMagnet: false,
  requireConfirmation: true,
  saleStartsAt: null,
  saleEndsAt: null,
  longDescription: null,
  promo: null,
  ...fields,
});

/** An active file product with one ready file, sold at 59 zł. */
async function activeFileProduct(ctx: TenantContext) {
  const slug = uniqueSlug('ebook');
  const id = await product(ctx, { kind: 'file', slug });
  await updateProduct(ctx, id, form(slug));
  const fileId = await storedFile(ctx);
  await addProductFile(ctx, id, { fileId, name: 'Ebook.pdf' });
  await setProductStatus(ctx, id, 'active');
  return { id, slug, fileId };
}

describe('the long description and the promo (ADR 0035)', () => {
  it('saves the long description through the rich text allowlist, with headings', async () => {
    const anna = randomUUID();
    const html =
      '<h2>Dla kogo</h2><p onclick="x()">Dla <strong>Ciebie</strong><script>x()</script></p>';
    const detail = await inTenant(anna, async (ctx) => {
      const slug = uniqueSlug('ebook');
      const id = await product(ctx, { kind: 'file', slug });
      await updateProduct(ctx, id, form(slug, { longDescription: html }));
      return getProduct(ctx, id);
    });
    expect(detail?.longDescription).toBe('<h2>Dla kogo</h2><p>Dla <strong>Ciebie</strong></p>');
  });

  it('sells at the promo inside its window and at the price outside it', async () => {
    const anna = randomUUID();
    const promo = { amount: 4900, startsAt: at(-1), endsAt: at(1) };
    const id = await inTenant(anna, async (ctx) => {
      const { id, slug } = await activeFileProduct(ctx);
      await updateProduct(ctx, id, form(slug, { promo }));
      return id;
    });
    const sale = (now: Date) => inTenant(anna, (ctx) => productSale(ctx, id, now));

    expect(await sale(NOW)).toMatchObject({
      forSale: true,
      price: { amount: 4900, compareAt: 5900, currency: 'PLN' },
      promo: { amount: 4900, endsAt: at(1) },
    });
    expect(await sale(at(1))).toMatchObject({
      price: { amount: 5900, compareAt: null },
      promo: null,
    });
    expect((await inTenant(anna, (ctx) => getProduct(ctx, id)))?.promo).toEqual(promo);
  });
});

describe('archive (ADR 0035)', () => {
  it('stops selling an archived product, keeps its access, and restores it as it was', async () => {
    const anna = randomUUID();
    const buyer = randomUUID();
    const events = recordingBus();
    const id = await inTenant(anna, async (ctx) => {
      const { id } = await activeFileProduct(ctx);
      await grantProductAccess(ctx, events, { productId: id, userId: buyer }, NOW);
      await archiveProduct(ctx, id, NOW);
      return id;
    });

    const archived = await inTenant(anna, (ctx) => getProduct(ctx, id));
    expect(archived).toMatchObject({ status: 'active', archivedAt: NOW });
    expect((await inTenant(anna, (ctx) => productSale(ctx, id, NOW)))?.forSale).toBe(false);
    expect(await inTenant(anna, (ctx) => productBuyers(ctx, id))).toHaveLength(1);

    await inTenant(anna, (ctx) => restoreProduct(ctx, id));
    expect((await inTenant(anna, (ctx) => getProduct(ctx, id)))?.archivedAt).toBeNull();
    expect((await inTenant(anna, (ctx) => productSale(ctx, id, NOW)))?.forSale).toBe(true);
  });
});

describe('the list (ADR 0035)', () => {
  it('tells which products sell now, with their cover and archive', async () => {
    const anna = randomUUID();
    const { active, draft } = await inTenant(anna, async (ctx) => ({
      active: (await activeFileProduct(ctx)).id,
      draft: await product(ctx, { kind: 'file' }),
    }));
    const { products } = await inTenant(anna, (ctx) =>
      listProducts(ctx, { page: 1, pageSize: 10 }),
    );
    expect(products.find((row) => row.id === active)).toMatchObject({
      forSale: true,
      coverFileId: null,
      archivedAt: null,
    });
    expect(products.find((row) => row.id === draft)?.forSale).toBe(false);
  });
});

describe('duplicate (ADR 0035)', () => {
  it('copies a file product as a draft that shares its files and cover, without its buyers', async () => {
    const anna = randomUUID();
    const events = recordingBus();
    const { original, copy } = await inTenant(anna, async (ctx) => {
      const { id, slug } = await activeFileProduct(ctx);
      await updateProduct(ctx, id, form(slug, { longDescription: '<p>Opis</p>' }));
      await setProductCover(ctx, events, id, await storedFile(ctx, { purpose: 'image' }));
      await grantProductAccess(ctx, events, { productId: id, userId: randomUUID() }, NOW);
      const copyId = await duplicateProduct(ctx, usage, id, {
        title: 'Ebook (kopia)',
        slug: uniqueSlug('ebook-kopia'),
      });
      return { original: await getProduct(ctx, id), copy: await getProduct(ctx, copyId) };
    });

    expect(copy).toMatchObject({
      kind: 'file',
      title: 'Ebook (kopia)',
      status: 'draft',
      archivedAt: null,
      description: original?.description,
      longDescription: '<p>Opis</p>',
      price: original?.price,
      coverFileId: original?.coverFileId,
      files: original?.files,
    });
    expect(await inTenant(anna, (ctx) => productBuyers(ctx, copy?.id ?? ''))).toEqual([]);
  });

  it("copies a bundle's items", async () => {
    const anna = randomUUID();
    const items = await inTenant(anna, async (ctx) => {
      const bundle = await product(ctx, { kind: 'bundle' });
      const file = await product(ctx, { kind: 'file' });
      await setBundleItems(ctx, bundle, [
        { kind: 'course', refId: await course(ctx) },
        { kind: 'product', refId: file },
      ]);
      const copy = await duplicateProduct(ctx, usage, bundle, {
        title: 'Pakiet (kopia)',
        slug: uniqueSlug('pakiet'),
      });
      return [(await getProduct(ctx, bundle))?.items, (await getProduct(ctx, copy))?.items];
    });
    expect(items[1]).toEqual(items[0]);
  });

  it('keeps a shared file for the original when the copy removes it', async () => {
    const anna = randomUUID();
    const events = recordingBus();
    const fileId = await inTenant(anna, async (ctx) => {
      const { id, fileId } = await activeFileProduct(ctx);
      const copy = await duplicateProduct(ctx, usage, id, {
        title: 'Kopia',
        slug: uniqueSlug('kopia'),
      });
      await removeProductFile(ctx, events, copy, fileId);
      expect((await getProduct(ctx, id))?.files.map((file) => file.fileId)).toEqual([fileId]);
      return fileId;
    });
    expect(events.emitted).toEqual([]);
    expect(fileId).toBeTruthy();
  });

  it('asks the usage gate first and checks the new address', async () => {
    const anna = randomUUID();
    await inTenant(anna, async (ctx) => {
      const { id, slug } = await activeFileProduct(ctx);
      await expect(
        duplicateProduct(ctx, refusingUsageGate({ used: 25, limit: 25 }), id, {
          title: 'Kopia',
          slug: 'kopia',
        }),
      ).rejects.toBeInstanceOf(UsageLimitReached);
      expect(await codeOf(duplicateProduct(ctx, usage, id, { title: 'Kopia', slug }))).toBe(
        'slug-taken',
      );
    });
  });

  it('finds a free address from a title', async () => {
    const anna = randomUUID();
    await inTenant(anna, async (ctx) => {
      expect(await freeProductSlug(ctx, 'Ebook (kopia)')).toBe('ebook-kopia');
      await product(ctx, { kind: 'file', slug: 'ebook-kopia' });
      expect(await freeProductSlug(ctx, 'Ebook (kopia)')).toBe('ebook-kopia-2');
    });
  });
});

describe('delete (ADR 0035)', () => {
  it('deletes a product nobody has, discarding the files and cover no other product uses', async () => {
    const anna = randomUUID();
    const events = recordingBus();
    const { fileId, coverId } = await inTenant(anna, async (ctx) => {
      const { id, fileId } = await activeFileProduct(ctx);
      const coverId = await storedFile(ctx, { purpose: 'image' });
      await setProductCover(ctx, events, id, coverId);
      await deleteProduct(ctx, events, id);
      expect(await getProduct(ctx, id)).toBeNull();
      return { fileId, coverId };
    });
    expect(events.emitted.map((event) => event.payload)).toEqual(
      expect.arrayContaining([{ fileId }, { fileId: coverId }]),
    );
    expect(events.emitted.every((event) => event.name === fileDiscarded.name)).toBe(true);
  });

  it('keeps the files a copy still uses', async () => {
    const anna = randomUUID();
    const events = recordingBus();
    await inTenant(anna, async (ctx) => {
      const { id } = await activeFileProduct(ctx);
      await duplicateProduct(ctx, usage, id, { title: 'Kopia', slug: uniqueSlug('kopia') });
      await deleteProduct(ctx, events, id);
    });
    expect(events.emitted).toEqual([]);
  });

  it('refuses a product someone has, or that a bundle holds', async () => {
    const anna = randomUUID();
    const events = recordingBus();
    await inTenant(anna, async (ctx) => {
      const bought = (await activeFileProduct(ctx)).id;
      await followProductPurchase(ctx, events, {
        productId: bought,
        userId: randomUUID(),
        paidAt: NOW,
      });
      // Access that ended still counts: someone bought it.
      await followProductPurchase(ctx, events, {
        productId: bought,
        userId: randomUUID(),
        paidAt: null,
      });
      expect(await codeOf(deleteProduct(ctx, events, bought))).toBe('has-buyers');

      const held = await product(ctx, { kind: 'file' });
      const bundle = await product(ctx, { kind: 'bundle' });
      await setBundleItems(ctx, bundle, [
        { kind: 'course', refId: await course(ctx) },
        { kind: 'product', refId: held },
      ]);
      expect(await codeOf(deleteProduct(ctx, events, held))).toBe('in-bundle');
    });
  });

  it('saves a bundle only after a delete of its item ends, then refuses the gone item', async () => {
    const anna = randomUUID();
    const events = recordingBus();
    const { bundle, courseId, ebook } = await inTenant(anna, async (ctx) => ({
      bundle: await product(ctx, { kind: 'bundle' }),
      courseId: await course(ctx),
      ebook: await product(ctx, { kind: 'file' }),
    }));
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    let held = () => {};
    const locked = new Promise<void>((resolve) => (held = resolve));
    // A delete in progress: it holds the bundles' lock (as the app's delete does) until it ends.
    const deleting = inTenant(anna, async (ctx) => {
      await lockBundles(ctx);
      held();
      await gate;
      await deleteProduct(ctx, events, ebook);
    });
    await locked;
    const saving = codeOf(
      inTenant(anna, (ctx) =>
        setBundleItems(ctx, bundle, [
          { kind: 'course', refId: courseId },
          { kind: 'product', refId: ebook },
        ]),
      ),
    );
    await new Promise((resolve) => setTimeout(resolve, 100));
    release();
    await deleting;
    expect(await saving).toBe('invalid-item');
  });

  it('refuses a lead magnet while an emailed claim can still be confirmed', async () => {
    const anna = randomUUID();
    const events = recordingBus();
    await inTenant(anna, async (ctx) => {
      const id = await product(ctx, {
        kind: 'file',
        price: PLN(0),
        leadMagnet: true,
        requireConfirmation: true,
      });
      await addProductFile(ctx, id, { fileId: await storedFile(ctx) });
      await setProductStatus(ctx, id, 'active');
      await requestFreeClaim(ctx, {
        productId: id,
        email: 'ola@example.com',
        name: 'Ola',
        now: NOW,
      });
      // Its link would stop working: the person is about to get the product.
      expect(await codeOf(deleteProduct(ctx, events, id, NOW))).toBe('has-buyers');
      // Once the link has expired, nothing waits on it.
      const later = new Date(NOW.getTime() + 25 * 60 * 60 * 1000);
      await deleteProduct(ctx, events, id, later);
      expect(await getProduct(ctx, id)).toBeNull();
    });
  });
});

describe('cover (ADR 0035)', () => {
  it('takes a ready image, and discards the one it replaces once no product uses it', async () => {
    const anna = randomUUID();
    const events = recordingBus();
    await inTenant(anna, async (ctx) => {
      const id = await product(ctx, { kind: 'file' });
      const first = await storedFile(ctx, { purpose: 'image' });
      await setProductCover(ctx, events, id, first);
      expect((await getProduct(ctx, id))?.coverFileId).toBe(first);

      expect(await codeOf(setProductCover(ctx, events, id, await storedFile(ctx)))).toBe(
        'invalid-file',
      );
      expect(
        await codeOf(
          setProductCover(
            ctx,
            events,
            id,
            await storedFile(ctx, { purpose: 'image', status: 'pending' }),
          ),
        ),
      ).toBe('invalid-file');

      await setProductCover(ctx, events, id, await storedFile(ctx, { purpose: 'image' }));
      expect(events.emitted).toEqual([{ name: fileDiscarded.name, payload: { fileId: first } }]);

      await setProductCover(ctx, events, id, null);
      expect((await getProduct(ctx, id))?.coverFileId).toBeNull();
      expect(events.emitted).toHaveLength(2);
    });
  });
});

describe('buyers (mockup ProductBuyers, ADR 0035)', () => {
  it('lists who has the product, newest first, with how they got it', async () => {
    const anna = randomUUID();
    const [ola, piotr] = [randomUUID(), randomUUID()];
    const events = recordingBus();
    const buyers = await inTenant(anna, async (ctx) => {
      const { id } = await activeFileProduct(ctx);
      await followProductPurchase(ctx, events, { productId: id, userId: ola, paidAt: at(-2) });
      await grantProductAccess(ctx, events, { productId: id, userId: piotr }, NOW);
      return productBuyers(ctx, id);
    });
    expect(buyers).toEqual([
      expect.objectContaining({
        userId: piotr,
        source: 'manual',
        grantedAt: NOW,
        accessUntil: null,
      }),
      expect.objectContaining({ userId: ola, source: 'purchase', grantedAt: at(-2) }),
    ]);
  });

  it('gives access by hand with or without its email', async () => {
    const anna = randomUUID();
    const events = recordingBus();
    await inTenant(anna, async (ctx) => {
      const { id } = await activeFileProduct(ctx);
      const silent = await grantProductAccess(
        ctx,
        events,
        { productId: id, userId: randomUUID(), notify: false },
        NOW,
      );
      const told = await grantProductAccess(
        ctx,
        events,
        { productId: id, userId: randomUUID() },
        NOW,
      );
      expect(events.emitted).toEqual([
        { name: productAccessGranted.name, payload: { accessId: silent, notify: false } },
        { name: productAccessGranted.name, payload: { accessId: told, notify: true } },
      ]);
    });
  });

  it('revokes access given by hand or for free, never a purchase', async () => {
    const anna = randomUUID();
    const [ola, piotr] = [randomUUID(), randomUUID()];
    const events = recordingBus();
    await inTenant(anna, async (ctx) => {
      const { id } = await activeFileProduct(ctx);
      await followProductPurchase(ctx, events, { productId: id, userId: ola, paidAt: at(-2) });
      await grantProductAccess(ctx, events, { productId: id, userId: piotr }, at(-1));

      await revokeProductAccess(ctx, { productId: id, userId: piotr }, NOW);
      expect(await codeOf(revokeProductAccess(ctx, { productId: id, userId: ola }, NOW))).toBe(
        'not-revocable',
      );
      expect(await codeOf(revokeProductAccess(ctx, { productId: id, userId: piotr }, NOW))).toBe(
        'not-found',
      );
      const buyers = await productBuyers(ctx, id);
      expect(buyers.find((buyer) => buyer.userId === piotr)?.accessUntil).toEqual(NOW);
    });
  });

  it('announces a lasting access again, so its email goes out again', async () => {
    const anna = randomUUID();
    const ola = randomUUID();
    const events = recordingBus();
    await inTenant(anna, async (ctx) => {
      const { id } = await activeFileProduct(ctx);
      const accessId = await grantProductAccess(
        ctx,
        events,
        { productId: id, userId: ola },
        at(-1),
      );
      events.emitted.length = 0;
      await resendProductAccess(ctx, events, { productId: id, userId: ola }, NOW);
      expect(events.emitted).toEqual([
        { name: productAccessGranted.name, payload: { accessId, notify: true } },
      ]);
      expect(
        await codeOf(
          resendProductAccess(ctx, events, { productId: id, userId: randomUUID() }, NOW),
        ),
      ).toBe('not-found');
    });
  });
});

describe('saved views (ADR 0035)', () => {
  it("keeps each person's views by name, replacing a view saved again under its name", async () => {
    const anna = randomUUID();
    const [owner, member] = [randomUUID(), randomUUID()];
    await inTenant(anna, async (ctx) => {
      await saveCatalogView(ctx, { userId: owner, name: 'Szkice', query: '?status=draft' });
      await saveCatalogView(ctx, { userId: owner, name: 'Ebooki', query: '?type=files' });
      await saveCatalogView(ctx, {
        userId: owner,
        name: 'Szkice',
        query: '?status=draft&sort=name',
      });
      await saveCatalogView(ctx, { userId: member, name: 'Moje', query: '' });

      const views = await listCatalogViews(ctx, owner);
      expect(views.map(({ name, query }) => ({ name, query }))).toEqual([
        { name: 'Ebooki', query: '?type=files' },
        { name: 'Szkice', query: '?status=draft&sort=name' },
      ]);
      await deleteCatalogView(ctx, owner, views[0]?.id ?? '');
      // Another person's view cannot be deleted.
      await deleteCatalogView(ctx, member, views[1]?.id ?? '');
      expect((await listCatalogViews(ctx, owner)).map((view) => view.name)).toEqual(['Szkice']);
    });
  });

  it('keeps at most 20 views per person', async () => {
    const anna = randomUUID();
    const owner = randomUUID();
    await inTenant(anna, async (ctx) => {
      for (let index = 0; index < 20; index += 1) {
        await saveCatalogView(ctx, { userId: owner, name: `Widok ${index}`, query: '' });
      }
      expect(
        await codeOf(saveCatalogView(ctx, { userId: owner, name: 'Widok 21', query: '' })),
      ).toBe('too-many-views');
      // Saving one again under its name is no new view.
      await saveCatalogView(ctx, { userId: owner, name: 'Widok 3', query: '?page=2' });
    });
  });

  it('isolates saved views between platforms (CLAUDE.md invariant 3)', async () => {
    await expectTenantIsolation({
      orm: orm(),
      entity: CatalogView,
      makeData: () => ({ userId: randomUUID(), name: 'Widok', query: '' }),
    });
  });
});

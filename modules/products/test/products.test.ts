import { randomUUID } from 'node:crypto';
import { StoredFile } from '@openeduro/files';
import { UsageLimitReached } from '@openeduro/platform';
import { refusingUsageGate } from '@openeduro/platform/testing';
import { expectTenantIsolation } from '@openeduro/testing';
import { describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import {
  Product,
  ProductError,
  addProductFile,
  createProduct,
  getProduct,
  listProducts,
  productSale,
  productSaleBySlug,
  setBundleItems,
  setProductStatus,
  updateProduct,
  type ProductInput,
} from '../src/index';
import { PLN, course, product, productsDatabase, storedFile, uniqueSlug, usage } from './harness';

const { orm, inTenant } = productsDatabase();

/** The editor's form as it saves `slug` with a price of 59 zł and nothing else set. */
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

const codeOf = (work: Promise<unknown>) =>
  work.then(
    () => 'resolved',
    (error: unknown) => (error instanceof ProductError ? error.code : error),
  );

describe('products (mockups ProductList, ProductEditor; PLAN 3)', () => {
  it('creates a draft without a price, with its address unique per platform', async () => {
    const anna = randomUUID();
    const id = await inTenant(anna, (ctx) =>
      createProduct(ctx, usage, { kind: 'file', title: ' Planner tygodniowy ', slug: 'planner' }),
    );

    expect(await inTenant(anna, (ctx) => getProduct(ctx, id))).toEqual({
      id,
      kind: 'file',
      title: 'Planner tygodniowy',
      slug: 'planner',
      description: null,
      status: 'draft',
      price: null,
      leadMagnet: false,
      requireConfirmation: true,
      saleStartsAt: null,
      saleEndsAt: null,
      longDescription: null,
      promo: null,
      coverFileId: null,
      archivedAt: null,
      forSale: false,
      files: [],
      items: [],
      meetings: null,
      createdAt: expect.any(Date),
    });
    expect(
      await codeOf(
        inTenant(anna, (ctx) =>
          createProduct(ctx, usage, { kind: 'bundle', title: 'Inny', slug: 'planner' }),
        ),
      ),
    ).toBe('slug-taken');
    // Another platform may use the same address.
    await inTenant(randomUUID(), (ctx) =>
      createProduct(ctx, usage, { kind: 'file', title: 'Inny', slug: 'planner' }),
    );
  });

  it('asks the usage gate first and creates nothing past a limit, nor from invalid input', async () => {
    const anna = randomUUID();
    const refused = await inTenant(anna, (ctx) =>
      createProduct(ctx, refusingUsageGate({ used: 25, limit: 25 }), {
        kind: 'file',
        title: 'Planner',
        slug: 'planner',
      }),
    ).catch((error: unknown) => error);
    const invalid = await inTenant(anna, (ctx) =>
      createProduct(ctx, usage, { kind: 'file', title: 'Pl', slug: 'planner' }),
    ).catch((error: unknown) => error);

    expect(refused).toBeInstanceOf(UsageLimitReached);
    expect(refused).toMatchObject({ kind: 'product' });
    expect(invalid).toBeInstanceOf(ZodError);
    expect(await inTenant(anna, (ctx) => listProducts(ctx, { page: 1, pageSize: 10 }))).toEqual({
      products: [],
      total: 0,
    });
  });

  it('saves the editor form, keeping the kind, and refuses another product’s address', async () => {
    const anna = randomUUID();
    const starts = new Date('2027-01-01T08:00:00Z');
    const ends = new Date('2027-02-01T08:00:00Z');
    const { id, other } = await inTenant(anna, async (ctx) => ({
      id: await product(ctx, { kind: 'file' }),
      other: await product(ctx, { kind: 'file', slug: 'zajety' }),
    }));

    await inTenant(anna, (ctx) =>
      updateProduct(
        ctx,
        id,
        form('ebook', {
          description: '  ',
          price: { amount: 5900, currency: 'EUR', compareAt: 7900, installments: 3 },
          saleStartsAt: starts,
          saleEndsAt: ends,
          requireConfirmation: false,
        }),
      ),
    );

    expect(await inTenant(anna, (ctx) => getProduct(ctx, id))).toMatchObject({
      kind: 'file',
      title: 'Ebook: 30 dni nawyków',
      slug: 'ebook',
      description: null,
      price: { amount: 5900, currency: 'EUR', compareAt: 7900, installments: 3 },
      requireConfirmation: false,
      saleStartsAt: starts,
      saleEndsAt: ends,
    });
    expect(await codeOf(inTenant(anna, (ctx) => updateProduct(ctx, other, form('ebook'))))).toBe(
      'slug-taken',
    );
    // Its own address again is fine.
    await inTenant(anna, (ctx) => updateProduct(ctx, id, form('ebook')));
    expect(await codeOf(inTenant(anna, (ctx) => updateProduct(ctx, randomUUID(), form('x'))))).toBe(
      'not-found',
    );
  });

  it('finds nothing of another platform, and nothing for an id that is not one', async () => {
    const anna = randomUUID();
    const id = await inTenant(anna, (ctx) => product(ctx, { kind: 'file' }));

    expect(await inTenant(randomUUID(), (ctx) => getProduct(ctx, id))).toBeNull();
    expect(await inTenant(anna, (ctx) => getProduct(ctx, 'not-an-id'))).toBeNull();
    expect(await codeOf(inTenant(randomUUID(), (ctx) => updateProduct(ctx, id, form('a'))))).toBe(
      'not-found',
    );
    expect(
      await codeOf(inTenant(randomUUID(), (ctx) => setProductStatus(ctx, id, 'retired'))),
    ).toBe('not-found');
  });

  it('lists products by kind, status and title (without case or diacritics), a page at a time', async () => {
    const anna = randomUUID();
    await inTenant(anna, async (ctx) => {
      await product(ctx, { kind: 'file', title: 'Łagodny start' });
      await product(ctx, { kind: 'file', title: 'Ćwiczenia' });
      await product(ctx, { kind: 'bundle', title: 'Pakiet Lider' });
      const retired = await product(ctx, { kind: 'file', title: 'Archiwum', price: PLN(100) });
      await addProductFile(ctx, retired, { fileId: await storedFile(ctx) });
      await setProductStatus(ctx, retired, 'retired');
    });
    const list = (options: Parameters<typeof listProducts>[1]) =>
      inTenant(anna, (ctx) => listProducts(ctx, options));

    const all = await list({ page: 1, pageSize: 2 });
    expect(all.total).toBe(4);
    expect(all.products.map((row) => row.title)).toEqual(['Archiwum', 'Ćwiczenia']);
    // When each was created, for the panel's sorting by date.
    expect(all.products.map((row) => row.createdAt)).toEqual([expect.any(Date), expect.any(Date)]);
    expect((await list({ page: 2, pageSize: 2 })).products.map((row) => row.title)).toEqual([
      'Łagodny start',
      'Pakiet Lider',
    ]);
    expect((await list({ kind: 'bundle', page: 1, pageSize: 10 })).products).toMatchObject([
      { title: 'Pakiet Lider', kind: 'bundle', status: 'draft', price: null, leadMagnet: false },
    ]);
    expect((await list({ status: 'retired', page: 1, pageSize: 10 })).products).toMatchObject([
      { title: 'Archiwum', price: { amount: 100, currency: 'PLN' } },
    ]);
    expect((await list({ query: 'LAGOD', page: 1, pageSize: 10 })).total).toBe(1);
    // The query is plain text, never a pattern.
    expect((await list({ query: '%', page: 1, pageSize: 10 })).total).toBe(0);
    expect((await list({ query: '\u0000', page: 1, pageSize: 10 })).total).toBe(0);
    expect(
      await inTenant(randomUUID(), (ctx) => listProducts(ctx, { page: 1, pageSize: 10 })),
    ).toMatchObject({ total: 0 });
  });

  it('activates a product only with a price and its content, and lets it be retired', async () => {
    const anna = randomUUID();
    const status = (id: string, next: 'draft' | 'active' | 'retired') =>
      codeOf(inTenant(anna, (ctx) => setProductStatus(ctx, id, next)));
    const { file, bundle, unpriced } = await inTenant(anna, async (ctx) => ({
      file: await product(ctx, { kind: 'file', price: PLN(1900) }),
      bundle: await product(ctx, { kind: 'bundle', price: PLN(0) }),
      unpriced: await product(ctx, { kind: 'file' }),
    }));

    // A file product needs a ready file, a bundle two items, any product a price.
    expect(await status(file, 'active')).toBe('not-ready');
    expect(await status(bundle, 'active')).toBe('not-ready');
    await inTenant(anna, async (ctx) => {
      await addProductFile(ctx, unpriced, { fileId: await storedFile(ctx) });
      await addProductFile(ctx, file, { fileId: await storedFile(ctx) });
      await setBundleItems(ctx, bundle, [
        { kind: 'course', refId: await course(ctx) },
        { kind: 'product', refId: file },
      ]);
    });
    expect(await status(unpriced, 'active')).toBe('not-ready');

    expect(await status(file, 'active')).toBe('resolved');
    expect(await status(bundle, 'active')).toBe('resolved');
    expect(await status(file, 'retired')).toBe('resolved');
    expect(await status(file, 'draft')).toBe('resolved');
    expect(await inTenant(anna, (ctx) => getProduct(ctx, bundle))).toMatchObject({
      status: 'active',
    });
  });

  it('does not activate a file product whose files the files module discarded since', async () => {
    const anna = randomUUID();
    const id = await inTenant(anna, async (ctx) => {
      const created = await product(ctx, { kind: 'file', price: PLN(1900) });
      const fileId = await storedFile(ctx);
      await addProductFile(ctx, created, { fileId });
      // As the files module leaves a file it discards.
      await ctx.em.nativeUpdate(StoredFile, { id: fileId }, { status: 'discarded' });
      return created;
    });

    expect(await codeOf(inTenant(anna, (ctx) => setProductStatus(ctx, id, 'active')))).toBe(
      'not-ready',
    );
  });

  it('keeps an active product sellable: its price cannot be taken away', async () => {
    const anna = randomUUID();
    const id = await inTenant(anna, async (ctx) => {
      const created = await product(ctx, { kind: 'file', slug: 'aktywny', price: PLN(1900) });
      await addProductFile(ctx, created, { fileId: await storedFile(ctx) });
      await setProductStatus(ctx, created, 'active');
      return created;
    });

    expect(
      await codeOf(
        inTenant(anna, (ctx) => updateProduct(ctx, id, form('aktywny', { price: null }))),
      ),
    ).toBe('not-ready');
    await inTenant(anna, (ctx) => updateProduct(ctx, id, form('aktywny', { price: PLN(0) })));
  });

  it('tells the catalogue and the checkout whether and at what price a product sells', async () => {
    const anna = randomUUID();
    const now = new Date('2027-01-10T12:00:00Z');
    const slug = uniqueSlug('pakiet');
    const { file, bundle, courseId } = await inTenant(anna, async (ctx) => {
      const fileId = await product(ctx, {
        kind: 'file',
        price: { amount: 4900, currency: 'PLN', compareAt: 7900, installments: 2 },
      });
      await addProductFile(ctx, fileId, { fileId: await storedFile(ctx) });
      const courseRef = await course(ctx);
      const bundleId = await product(ctx, {
        kind: 'bundle',
        slug,
        title: 'Pakiet Lider',
        description: 'Kurs i ebook.',
        price: PLN(0),
        leadMagnet: true,
        requireConfirmation: false,
        saleStartsAt: new Date('2027-01-10T12:00:00Z'),
        saleEndsAt: new Date('2027-01-20T12:00:00Z'),
      });
      await setBundleItems(ctx, bundleId, [
        { kind: 'course', refId: courseRef },
        { kind: 'product', refId: fileId },
      ]);
      return { file: fileId, bundle: bundleId, courseId: courseRef };
    });
    const sale = (id: string, at = now) => inTenant(anna, (ctx) => productSale(ctx, id, at));

    expect(await sale(file)).toMatchObject({
      productId: file,
      kind: 'file',
      status: 'draft',
      forSale: false,
      price: { amount: 4900, currency: 'PLN', compareAt: 7900, installments: 2 },
    });
    expect(await sale(file)).not.toHaveProperty('items');

    await inTenant(anna, (ctx) => setProductStatus(ctx, bundle, 'active'));
    const expected = {
      productId: bundle,
      kind: 'bundle',
      title: 'Pakiet Lider',
      slug,
      description: 'Kurs i ebook.',
      status: 'active',
      forSale: true,
      leadMagnet: true,
      requireConfirmation: false,
      price: { amount: 0, currency: 'PLN', compareAt: null, installments: null },
      promo: null,
      coverFileId: null,
      items: [
        { kind: 'course', refId: courseId },
        { kind: 'product', refId: file },
      ],
    };
    expect(await sale(bundle)).toEqual(expected);
    expect(await inTenant(anna, (ctx) => productSaleBySlug(ctx, slug, now))).toEqual(expected);
    // Before its start and from its end it does not sell.
    expect(await sale(bundle, new Date('2027-01-10T11:59:59Z'))).toMatchObject({ forSale: false });
    expect(await sale(bundle, new Date('2027-01-20T12:00:00Z'))).toMatchObject({ forSale: false });

    expect(await sale(randomUUID())).toBeNull();
    expect(await sale('not-an-id')).toBeNull();
    expect(await inTenant(randomUUID(), (ctx) => productSale(ctx, bundle, now))).toBeNull();
    expect(await inTenant(anna, (ctx) => productSaleBySlug(ctx, 'nie-ma', now))).toBeNull();
    expect(await inTenant(randomUUID(), (ctx) => productSaleBySlug(ctx, slug, now))).toBeNull();
  });

  it('isolates products between platforms (CLAUDE.md invariant 3)', async () => {
    await expectTenantIsolation({
      orm: orm(),
      entity: Product,
      makeData: () => ({
        kind: 'file',
        title: 'Planner',
        slug: uniqueSlug('planner'),
        searchKey: 'planner',
        status: 'draft',
      }),
    });
  });
});

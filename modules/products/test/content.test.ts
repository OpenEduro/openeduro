import { randomUUID } from 'node:crypto';
import { fileDiscarded } from '@openeduro/files';
import type { TenantContext } from '@openeduro/platform';
import { expectTenantIsolation } from '@openeduro/testing';
import { describe, expect, it } from 'vitest';
import {
  PRODUCT_FILES_MAX,
  ProductBundleItem,
  ProductError,
  ProductFile,
  addProductFile,
  duplicateProduct,
  getProduct,
  moveProductFile,
  removeProductFile,
  renameProductFile,
  bundlesContaining,
  productSale,
  sellsMeetingsOf,
  setBundleItems,
  setProductMeetings,
  setProductStatus,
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

const { orm, inTenant } = productsDatabase();

const codeOf = (work: Promise<unknown>) =>
  work.then(
    () => 'resolved',
    (error: unknown) => (error instanceof ProductError ? error.code : error),
  );

const filesOf = async (tenantId: string, productId: string) =>
  (await inTenant(tenantId, (ctx) => getProduct(ctx, productId)))?.files;

describe("a file product's files (mockup ProductEditor)", () => {
  it('adds ready product files in order, under their stored or their own name, each once', async () => {
    const anna = randomUUID();
    const { id, ebook, audio } = await inTenant(anna, async (ctx) => ({
      id: await product(ctx, { kind: 'file' }),
      ebook: await storedFile(ctx, { name: '30-dni-nawykow.pdf' }),
      audio: await storedFile(ctx, { name: 'nagranie.mp3' }),
    }));

    await inTenant(anna, async (ctx) => {
      await addProductFile(ctx, id, { fileId: ebook });
      await addProductFile(ctx, id, { fileId: audio, name: ' Wersja audio ' });
      // Twice changes nothing.
      await addProductFile(ctx, id, { fileId: ebook, name: 'Inna nazwa' });
    });

    expect(await filesOf(anna, id)).toEqual([
      { fileId: ebook, name: '30-dni-nawykow.pdf' },
      { fileId: audio, name: 'Wersja audio' },
    ]);
  });

  it('refuses files that are not ready product files of the platform, and files for a bundle', async () => {
    const anna = randomUUID();
    const other = randomUUID();
    const { id, bundle, pending, attachment } = await inTenant(anna, async (ctx) => ({
      id: await product(ctx, { kind: 'file' }),
      bundle: await product(ctx, { kind: 'bundle' }),
      pending: await storedFile(ctx, { status: 'pending' }),
      attachment: await storedFile(ctx, { purpose: 'attachment' }),
    }));
    const foreign = await inTenant(other, (ctx) => storedFile(ctx));
    const add = (productId: string, fileId: string) =>
      codeOf(inTenant(anna, (ctx) => addProductFile(ctx, productId, { fileId })));

    expect(await add(id, pending)).toBe('invalid-file');
    expect(await add(id, attachment)).toBe('invalid-file');
    expect(await add(id, foreign)).toBe('invalid-file');
    expect(await add(id, randomUUID())).toBe('invalid-file');
    expect(await add(bundle, await inTenant(anna, (ctx) => storedFile(ctx)))).toBe('wrong-kind');
    expect(await add(randomUUID(), pending)).toBe('not-found');
    expect(await filesOf(anna, id)).toEqual([]);
  });

  it(`holds at most ${PRODUCT_FILES_MAX} files`, async () => {
    const anna = randomUUID();
    const id = await inTenant(anna, async (ctx) => {
      const created = await product(ctx, { kind: 'file' });
      for (let index = 0; index < PRODUCT_FILES_MAX; index += 1) {
        await addProductFile(ctx, created, { fileId: await storedFile(ctx) });
      }
      return created;
    });

    expect(
      await codeOf(
        inTenant(anna, async (ctx) => addProductFile(ctx, id, { fileId: await storedFile(ctx) })),
      ),
    ).toBe('too-many-files');
  });

  it('renames and moves a file (clamped to the ends), and refuses a file the product does not have', async () => {
    const anna = randomUUID();
    const { id, a, b, c } = await inTenant(anna, async (ctx) => {
      const created = await product(ctx, { kind: 'file' });
      const ids = { a: await storedFile(ctx), b: await storedFile(ctx), c: await storedFile(ctx) };
      for (const fileId of Object.values(ids)) await addProductFile(ctx, created, { fileId });
      return { id: created, ...ids };
    });
    const order = async () => (await filesOf(anna, id))?.map((file) => file.fileId);

    await inTenant(anna, (ctx) => moveProductFile(ctx, id, c, 0));
    expect(await order()).toEqual([c, a, b]);
    await inTenant(anna, (ctx) => moveProductFile(ctx, id, c, 99));
    expect(await order()).toEqual([a, b, c]);
    await inTenant(anna, (ctx) => moveProductFile(ctx, id, a, -5));
    expect(await order()).toEqual([a, b, c]);

    await inTenant(anna, (ctx) => renameProductFile(ctx, id, b, 'Ćwiczenia (PDF)'));
    expect((await filesOf(anna, id))?.[1]).toEqual({ fileId: b, name: 'Ćwiczenia (PDF)' });

    const unknown = randomUUID();
    expect(await codeOf(inTenant(anna, (ctx) => moveProductFile(ctx, id, unknown, 0)))).toBe(
      'not-found',
    );
    expect(await codeOf(inTenant(anna, (ctx) => renameProductFile(ctx, id, unknown, 'x')))).toBe(
      'not-found',
    );
  });

  it('removes a file and discards it once no product uses it; an active product keeps its last file', async () => {
    const anna = randomUUID();
    const { id, other, shared, own } = await inTenant(anna, async (ctx) => {
      const ids = {
        id: await product(ctx, { kind: 'file', price: PLN(1900) }),
        other: await product(ctx, { kind: 'file' }),
        shared: await storedFile(ctx),
        own: await storedFile(ctx),
      };
      await addProductFile(ctx, ids.id, { fileId: ids.shared });
      await addProductFile(ctx, ids.id, { fileId: ids.own });
      await addProductFile(ctx, ids.other, { fileId: ids.shared });
      await setProductStatus(ctx, ids.id, 'active');
      return ids;
    });
    const events = recordingBus();
    const remove = (fileId: string) =>
      codeOf(inTenant(anna, (ctx) => removeProductFile(ctx, events, id, fileId)));

    expect(await remove(shared)).toBe('resolved');
    expect(await remove(shared)).toBe('resolved');
    expect(await filesOf(anna, id)).toEqual([{ fileId: own, name: 'poradnik.pdf' }]);
    expect(events.emitted).toEqual([]);

    expect(await remove(own)).toBe('not-ready');
    await inTenant(anna, (ctx: TenantContext) => setProductStatus(ctx, id, 'retired'));
    expect(await remove(own)).toBe('resolved');
    expect(events.emitted).toEqual([{ name: fileDiscarded.name, payload: { fileId: own } }]);
    expect(await filesOf(anna, other)).toEqual([{ fileId: shared, name: 'poradnik.pdf' }]);
  });

  it('isolates product files between platforms (CLAUDE.md invariant 3)', async () => {
    const owner = randomUUID();
    const productId = await inTenant(owner, (ctx) => product(ctx, { kind: 'file' }));
    await expectTenantIsolation({
      orm: orm(),
      entity: ProductFile,
      owner,
      makeData: () => ({ product: productId, fileId: randomUUID(), name: 'a.pdf', position: 0 }),
    });
  });
});

describe("a bundle's items (mockup ProductEditor)", () => {
  it('holds courses and file products of the platform in order, replaced as a whole', async () => {
    const anna = randomUUID();
    const { bundle, courseId, ebook, planner } = await inTenant(anna, async (ctx) => ({
      bundle: await product(ctx, { kind: 'bundle' }),
      courseId: await course(ctx),
      ebook: await product(ctx, { kind: 'file' }),
      planner: await product(ctx, { kind: 'file' }),
    }));
    const items = async () => (await inTenant(anna, (ctx) => getProduct(ctx, bundle)))?.items;

    await inTenant(anna, (ctx) =>
      setBundleItems(ctx, bundle, [
        { kind: 'product', refId: ebook },
        { kind: 'course', refId: courseId },
      ]),
    );
    expect(await items()).toEqual([
      { kind: 'product', refId: ebook },
      { kind: 'course', refId: courseId },
    ]);

    await inTenant(anna, (ctx) =>
      setBundleItems(ctx, bundle, [
        { kind: 'course', refId: courseId },
        { kind: 'product', refId: planner },
        { kind: 'product', refId: ebook },
      ]),
    );
    expect(await items()).toEqual([
      { kind: 'course', refId: courseId },
      { kind: 'product', refId: planner },
      { kind: 'product', refId: ebook },
    ]);
  });

  it('finds the bundles that hold a course or a product', async () => {
    const anna = randomUUID();
    const ids = await inTenant(anna, async (ctx) => ({
      first: await product(ctx, { kind: 'bundle' }),
      second: await product(ctx, { kind: 'bundle' }),
      courseId: await course(ctx),
      ebook: await product(ctx, { kind: 'file' }),
    }));
    await inTenant(anna, async (ctx) => {
      await setBundleItems(ctx, ids.first, [
        { kind: 'course', refId: ids.courseId },
        { kind: 'product', refId: ids.ebook },
      ]);
      await setBundleItems(ctx, ids.second, [
        { kind: 'course', refId: ids.courseId },
        { kind: 'course', refId: await course(ctx) },
      ]);
    });
    const containing = (kind: 'course' | 'product', refId: string) =>
      inTenant(anna, (ctx) => bundlesContaining(ctx, { kind, refId }));

    expect((await containing('course', ids.courseId)).sort()).toEqual(
      [ids.first, ids.second].sort(),
    );
    expect(await containing('product', ids.ebook)).toEqual([ids.first]);
    expect(await containing('product', randomUUID())).toEqual([]);
    expect(
      await inTenant(randomUUID(), (ctx) =>
        bundlesContaining(ctx, { kind: 'course', refId: ids.courseId }),
      ),
    ).toEqual([]);
  });

  it('refuses bundles, itself, unknown or foreign courses and products, and items for a file product', async () => {
    const anna = randomUUID();
    const other = randomUUID();
    const { bundle, inner, ebook, courseId } = await inTenant(anna, async (ctx) => ({
      bundle: await product(ctx, { kind: 'bundle' }),
      inner: await product(ctx, { kind: 'bundle' }),
      ebook: await product(ctx, { kind: 'file' }),
      courseId: await course(ctx),
    }));
    const { foreignCourse, foreignProduct } = await inTenant(other, async (ctx) => ({
      foreignCourse: await course(ctx),
      foreignProduct: await product(ctx, { kind: 'file' }),
    }));
    const set = (id: string, ...items: { kind: 'course' | 'product'; refId: string }[]) =>
      codeOf(inTenant(anna, (ctx) => setBundleItems(ctx, id, items)));
    const ok = { kind: 'course', refId: courseId } as const;

    expect(await set(bundle, ok, { kind: 'product', refId: inner })).toBe('invalid-item');
    expect(await set(bundle, ok, { kind: 'product', refId: bundle })).toBe('invalid-item');
    expect(await set(bundle, ok, { kind: 'product', refId: randomUUID() })).toBe('invalid-item');
    expect(await set(bundle, ok, { kind: 'course', refId: randomUUID() })).toBe('invalid-item');
    expect(await set(bundle, ok, { kind: 'course', refId: foreignCourse })).toBe('invalid-item');
    expect(await set(bundle, ok, { kind: 'product', refId: foreignProduct })).toBe('invalid-item');
    expect(await set(ebook, ok, { kind: 'product', refId: bundle })).toBe('wrong-kind');
    expect(await set(randomUUID(), ok, { kind: 'product', refId: ebook })).toBe('not-found');
    expect((await inTenant(anna, (ctx) => getProduct(ctx, bundle)))?.items).toEqual([]);
  });

  it('isolates bundle items between platforms (CLAUDE.md invariant 3)', async () => {
    const owner = randomUUID();
    const bundle = await inTenant(owner, (ctx) => product(ctx, { kind: 'bundle' }));
    await expectTenantIsolation({
      orm: orm(),
      entity: ProductBundleItem,
      owner,
      makeData: () => ({ bundle, kind: 'course', refId: randomUUID(), position: 0 }),
    });
  });
});

describe("a product's meetings (ADR 0058)", () => {
  const meetings = () => ({ typeId: randomUUID(), count: 5 });

  it('are set as a whole, sell once there is a price, and go with a copy', async () => {
    await inTenant(randomUUID(), async (ctx) => {
      const id = await product(ctx, { kind: 'meetings', price: PLN(90_000) });
      await expect(setProductStatus(ctx, id, 'active')).rejects.toMatchObject({
        code: 'not-ready',
      });
      const given = meetings();
      await setProductMeetings(ctx, id, given);
      await setProductStatus(ctx, id, 'active');
      expect((await getProduct(ctx, id))?.meetings).toEqual(given);
      expect((await productSale(ctx, id))?.meetings).toEqual(given);
      expect(await sellsMeetingsOf(ctx, given.typeId)).toBe(true);
      expect(await sellsMeetingsOf(ctx, randomUUID())).toBe(false);
      const copy = await duplicateProduct(ctx, usage, id, {
        title: 'Kopia',
        slug: uniqueSlug('kopia'),
      });
      expect((await getProduct(ctx, copy))?.meetings).toEqual(given);
    });
  });

  it('refuse more than 20, and products of another kind', async () => {
    await inTenant(randomUUID(), async (ctx) => {
      const id = await product(ctx, { kind: 'meetings' });
      await expect(setProductMeetings(ctx, id, { ...meetings(), count: 21 })).rejects.toThrow();
      const file = await product(ctx, { kind: 'file' });
      await expect(setProductMeetings(ctx, file, meetings())).rejects.toMatchObject({
        code: 'wrong-kind',
      });
    });
  });

  it('may be in a bundle', async () => {
    await inTenant(randomUUID(), async (ctx) => {
      const bundle = await product(ctx, { kind: 'bundle' });
      const id = await product(ctx, { kind: 'meetings' });
      await setBundleItems(ctx, bundle, [
        { kind: 'product', refId: id },
        { kind: 'course', refId: await course(ctx) },
      ]);
      expect((await getProduct(ctx, bundle))?.items).toHaveLength(2);
    });
  });
});

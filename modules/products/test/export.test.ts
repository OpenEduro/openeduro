import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { addProductFile, exportProducts, grantProductAccess, setBundleItems } from '../src/index';
import { PLN, course, product, productsDatabase, recordingBus, storedFile } from './harness';

const { inTenant } = productsDatabase();

describe('the products in the platform’s data export (ADR 0015)', () => {
  it('exports each product with its price, files, bundle items and who has access, and nothing of another platform', async () => {
    const tenant = randomUUID();
    const userId = randomUUID();
    const ids = await inTenant(tenant, async (ctx) => {
      const ebook = await product(ctx, { kind: 'file', title: 'Ebook', price: PLN(2_900) });
      const fileId = await storedFile(ctx, { name: 'ebook.pdf' });
      await addProductFile(ctx, ebook, { fileId });
      const bundle = await product(ctx, { kind: 'bundle', title: 'Pakiet' });
      const courseId = await course(ctx);
      await setBundleItems(ctx, bundle, [
        { kind: 'course', refId: courseId },
        { kind: 'product', refId: ebook },
      ]);
      await grantProductAccess(ctx, recordingBus(), { productId: ebook, userId });
      return { ebook, fileId, bundle, courseId };
    });

    const exported = await inTenant(tenant, exportProducts);
    expect(exported).toEqual([
      expect.objectContaining({
        id: ids.ebook,
        kind: 'file',
        title: 'Ebook',
        status: 'draft',
        price: expect.objectContaining({ amount: 2_900, currency: 'PLN' }),
        files: [{ fileId: ids.fileId, name: 'ebook.pdf' }],
        items: [],
        access: [expect.objectContaining({ userId, source: 'manual' })],
      }),
      expect.objectContaining({
        id: ids.bundle,
        kind: 'bundle',
        items: [
          { kind: 'course', refId: ids.courseId },
          { kind: 'product', refId: ids.ebook },
        ],
        access: [],
      }),
    ]);
    expect(await inTenant(randomUUID(), exportProducts)).toEqual([]);
  });
});

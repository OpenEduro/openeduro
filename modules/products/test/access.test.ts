import { randomUUID } from 'node:crypto';
import type { TenantContext } from '@openeduro/platform';
import { expectTenantIsolation } from '@openeduro/testing';
import { describe, expect, it } from 'vitest';
import {
  ProductAccess,
  ProductError,
  addProductFile,
  followProductPurchase,
  grantFreeProduct,
  grantProductAccess,
  productAccess,
  productAccessOf,
  hasProductAccess,
  lastingProductCounts,
  productAccessGranted,
  productFileForStudent,
  revokeProductAccess,
  setBundleItems,
  setProductStatus,
  studentProductAccesses,
  studentProducts,
} from '../src/index';
import {
  PLN,
  course,
  product,
  productsDatabase,
  recordingBus,
  storedFile,
  type RecordingBus,
} from './harness';

const { orm, inTenant } = productsDatabase();

const PAID = new Date('2027-01-04T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const days = (count: number) => new Date(PAID.getTime() + count * DAY);

const codeOf = (work: Promise<unknown>) =>
  work.then(
    () => 'resolved',
    (error: unknown) => (error instanceof ProductError ? error.code : error),
  );

/** An active file product of `tenantId` with one file, at `price`. */
async function fileProduct(
  tenantId: string,
  price = PLN(4900),
): Promise<{ productId: string; fileId: string }> {
  return inTenant(tenantId, async (ctx) => {
    const productId = await product(ctx, { kind: 'file', title: 'Ebook', price });
    const fileId = await storedFile(ctx, { name: 'ebook.pdf' });
    await addProductFile(ctx, productId, { fileId });
    await setProductStatus(ctx, productId, 'active');
    return { productId, fileId };
  });
}

const follow = (
  tenantId: string,
  input: { productId: string; userId: string; paidAt: Date | null },
  { events = recordingBus(), now = PAID }: { events?: RecordingBus; now?: Date } = {},
) => inTenant(tenantId, (ctx) => followProductPurchase(ctx, events, input, now));

const accessOf = (tenantId: string, productId: string, userId: string) =>
  inTenant(tenantId, ({ em }: TenantContext) =>
    em.find(ProductAccess, { product: productId, userId }),
  );

const granted = (events: RecordingBus) =>
  events.emitted.map(({ name, payload }) => {
    expect(name).toBe(productAccessGranted.name);
    return (payload as { accessId: string }).accessId;
  });

describe('access from purchases (PLAN 3, mirroring enrolments)', () => {
  it('counts access as bought once a purchase reopens it, so a refund closes it (ADR 0038)', async () => {
    const tenant = randomUUID();
    const { productId } = await fileProduct(tenant);
    const userId = randomUUID();
    await inTenant(tenant, (ctx) => grantProductAccess(ctx, recordingBus(), { productId, userId }));
    await inTenant(tenant, (ctx) => revokeProductAccess(ctx, { productId, userId }, new Date()));

    const bought = new Date();
    await follow(tenant, { productId, userId, paidAt: bought }, { now: bought });
    expect(await accessOf(tenant, productId, userId)).toMatchObject([
      { source: 'purchase', accessUntil: null },
    ]);
    await follow(tenant, { productId, userId, paidAt: null }, { now: bought });
    expect(await accessOf(tenant, productId, userId)).toMatchObject([{ accessUntil: bought }]);
  });

  it('opens a bought product to its buyer for good, announced once, whatever is delivered again', async () => {
    const tenant = randomUUID();
    const { productId } = await fileProduct(tenant);
    const userId = randomUUID();
    const events = recordingBus();

    await follow(tenant, { productId, userId, paidAt: PAID }, { events });
    await follow(tenant, { productId, userId, paidAt: days(1) }, { events, now: days(1) });

    const rows = await accessOf(tenant, productId, userId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ source: 'purchase', grantedAt: PAID, accessUntil: null });
    expect(granted(events)).toEqual([rows[0]?.id]);
  });

  it('closes a product nothing pays for any more, opens it again when bought again, and leaves other access alone', async () => {
    const tenant = randomUUID();
    const { productId } = await fileProduct(tenant);
    const buyer = randomUUID();
    const events = recordingBus();
    await follow(tenant, { productId, userId: buyer, paidAt: PAID }, { events });

    await follow(tenant, { productId, userId: buyer, paidAt: null }, { now: days(3) });
    await follow(tenant, { productId, userId: buyer, paidAt: null }, { now: days(5) });
    expect(await accessOf(tenant, productId, buyer)).toMatchObject([{ accessUntil: days(3) }]);
    expect(await inTenant(tenant, (ctx) => hasProductAccess(ctx, productId, buyer, days(4)))).toBe(
      false,
    );

    await follow(tenant, { productId, userId: buyer, paidAt: days(6) }, { events, now: days(6) });
    expect(await accessOf(tenant, productId, buyer)).toMatchObject([{ accessUntil: null }]);
    expect(events.emitted).toHaveLength(1);

    // Access the creator gave, or a free claim, is not a purchase's to close.
    const added = randomUUID();
    await inTenant(tenant, (ctx) =>
      grantProductAccess(ctx, recordingBus(), { productId, userId: added }, PAID),
    );
    await follow(tenant, { productId, userId: added, paidAt: null });
    expect(await accessOf(tenant, productId, added)).toMatchObject([
      { source: 'manual', accessUntil: null },
    ]);
    // Nobody to close.
    await follow(tenant, { productId, userId: randomUUID(), paidAt: null });
  });

  it('opens nothing for a product the platform does not have', async () => {
    const tenant = randomUUID();
    const { productId } = await fileProduct(randomUUID());
    const events = recordingBus();
    const userId = randomUUID();

    await follow(tenant, { productId, userId, paidAt: PAID }, { events });
    await follow(tenant, { productId: 'not-an-id', userId, paidAt: PAID }, { events });

    expect(await accessOf(tenant, productId, userId)).toEqual([]);
    expect(events.emitted).toEqual([]);
  });
});

describe('an access as its email tells it', () => {
  it('reads an access by its id: the product, its title, the student and the end', async () => {
    const tenant = randomUUID();
    const { productId } = await fileProduct(tenant);
    const userId = randomUUID();
    const events = recordingBus();
    await follow(tenant, { productId, userId, paidAt: PAID }, { events });
    const [granted] = events.emitted;
    const accessId = (granted?.payload as { accessId: string }).accessId;

    expect(await inTenant(tenant, (ctx) => productAccess(ctx, accessId))).toEqual({
      productId,
      kind: 'file',
      userId,
      title: expect.any(String),
      source: 'purchase',
      grantedAt: PAID,
      accessUntil: null,
    });
    expect(await inTenant(randomUUID(), (ctx) => productAccess(ctx, accessId))).toBeNull();
    expect(await inTenant(tenant, (ctx) => productAccess(ctx, 'not-an-id'))).toBeNull();
  });
});

describe('access given by the creator and by free claims (mockup ProductBuyers)', () => {
  it('gives access by hand to any product, once while it lasts, and again after a purchase closed', async () => {
    const tenant = randomUUID();
    const { productId } = await fileProduct(tenant);
    const draft = await inTenant(tenant, (ctx) => product(ctx, { kind: 'file' }));
    const userId = randomUUID();
    const events = recordingBus();
    const grant = (id: string, user = userId, now = PAID) =>
      inTenant(tenant, (ctx) =>
        grantProductAccess(ctx, events, { productId: id, userId: user }, now),
      );

    const accessId = await grant(draft);
    expect(await codeOf(grant(draft))).toBe('has-access');
    expect(await codeOf(grant(randomUUID()))).toBe('not-found');

    const buyer = randomUUID();
    await follow(tenant, { productId, userId: buyer, paidAt: PAID }, { events });
    await follow(tenant, { productId, userId: buyer, paidAt: null }, { now: days(1) });
    const reopened = await grant(productId, buyer, days(2));
    expect(await accessOf(tenant, productId, buyer)).toMatchObject([
      { id: reopened, source: 'manual', accessUntil: null },
    ]);
    expect(granted(events)).toEqual([accessId, expect.any(String), reopened]);
  });

  it('gives meetings by hand again, as they are used up (ADR 0058)', async () => {
    const bus = recordingBus();
    await inTenant(randomUUID(), async (ctx) => {
      const productId = await product(ctx, { kind: 'meetings' });
      const userId = randomUUID();
      const now = new Date();
      const first = await grantProductAccess(ctx, bus, { productId, userId }, now);
      const later = new Date(now.getTime() + 1000);
      expect(await grantProductAccess(ctx, bus, { productId, userId }, later)).toBe(first);
      expect(await productAccess(ctx, first)).toMatchObject({ grantedAt: later });
      expect(bus.emitted).toHaveLength(2);
    });
  });

  it('gives a free product that is for sale, once', async () => {
    const tenant = randomUUID();
    const free = await fileProduct(tenant, PLN(0));
    const paid = await fileProduct(tenant, PLN(100));
    const draft = await inTenant(tenant, (ctx) => product(ctx, { kind: 'file', price: PLN(0) }));
    const userId = randomUUID();
    const events = recordingBus();
    const claim = (productId: string) =>
      inTenant(tenant, (ctx) => grantFreeProduct(ctx, events, { productId, userId }, PAID));

    const accessId = await claim(free.productId);
    expect(await claim(free.productId)).toBe(accessId);
    expect(await accessOf(tenant, free.productId, userId)).toMatchObject([{ source: 'free' }]);
    expect(granted(events)).toEqual([accessId]);

    expect(await codeOf(claim(paid.productId))).toBe('not-for-sale');
    expect(await codeOf(claim(draft))).toBe('not-for-sale');
    expect(await codeOf(claim(randomUUID()))).toBe('not-found');
  });

  it('isolates access between platforms (CLAUDE.md invariant 3)', async () => {
    const owner = randomUUID();
    const productId = await inTenant(owner, (ctx) => product(ctx, { kind: 'file' }));
    await expectTenantIsolation({
      orm: orm(),
      entity: ProductAccess,
      owner,
      makeData: () => ({
        product: productId,
        userId: randomUUID(),
        source: 'manual',
        grantedAt: new Date(),
      }),
    });
  });
});

describe('the student area (PLAN 3)', () => {
  it("lists the student's file products with their files, also those of a bundle they have", async () => {
    const tenant = randomUUID();
    const ebook = await fileProduct(tenant);
    const audio = await fileProduct(tenant);
    const unrelated = await fileProduct(tenant);
    const bundle = await inTenant(tenant, async (ctx) => {
      const id = await product(ctx, { kind: 'bundle', title: 'Pakiet', price: PLN(9900) });
      await setBundleItems(ctx, id, [
        { kind: 'course', refId: await course(ctx) },
        { kind: 'product', refId: audio.productId },
      ]);
      return id;
    });
    const userId = randomUUID();
    await follow(tenant, { productId: ebook.productId, userId, paidAt: PAID });
    await follow(tenant, { productId: bundle, userId, paidAt: PAID });
    const mine = () => inTenant(tenant, (ctx) => studentProducts(ctx, userId, PAID));

    expect(await mine()).toEqual(
      [
        {
          productId: ebook.productId,
          title: 'Ebook',
          slug: expect.any(String),
          files: [{ fileId: ebook.fileId, name: 'ebook.pdf' }],
        },
        {
          productId: audio.productId,
          title: 'Ebook',
          slug: expect.any(String),
          files: [{ fileId: audio.fileId, name: 'ebook.pdf' }],
        },
      ].sort((a, b) => (a.productId < b.productId ? -1 : 1)),
    );
    expect(
      await inTenant(tenant, (ctx) => hasProductAccess(ctx, audio.productId, userId, PAID)),
    ).toBe(true);
    expect(
      await inTenant(tenant, (ctx) => hasProductAccess(ctx, unrelated.productId, userId, PAID)),
    ).toBe(false);

    // The bundle refunded: its products close with it.
    await follow(tenant, { productId: bundle, userId, paidAt: null }, { now: days(1) });
    expect(
      (await inTenant(tenant, (ctx) => studentProducts(ctx, userId, days(2)))).map(
        (row) => row.productId,
      ),
    ).toEqual([ebook.productId]);
    expect(await inTenant(randomUUID(), (ctx) => studentProducts(ctx, userId, PAID))).toEqual([]);
  });

  it("hands out a product's file only to a student with access, and only a file of that product", async () => {
    const tenant = randomUUID();
    const ebook = await fileProduct(tenant);
    const other = await fileProduct(tenant);
    const userId = randomUUID();
    await follow(tenant, { productId: ebook.productId, userId, paidAt: PAID });
    const file = (productId: string, fileId: string, user = userId, now = PAID) =>
      inTenant(tenant, (ctx) => productFileForStudent(ctx, productId, fileId, user, now));

    expect(await file(ebook.productId, ebook.fileId)).toBe(ebook.fileId);
    expect(await file(ebook.productId, other.fileId)).toBeNull();
    expect(await file(other.productId, other.fileId)).toBeNull();
    expect(await file(ebook.productId, ebook.fileId, randomUUID())).toBeNull();
    expect(await file('not-an-id', ebook.fileId)).toBeNull();
    expect(await file(ebook.productId, 'not-an-id')).toBeNull();

    await follow(tenant, { productId: ebook.productId, userId, paidAt: null }, { now: days(1) });
    expect(await file(ebook.productId, ebook.fileId, userId, days(1))).toBeNull();
  });
});

describe('a buyer’s access for the order history (ADR 0037)', () => {
  it('tells when a buyer’s products opened and until when', async () => {
    const tenant = randomUUID();
    const { productId } = await fileProduct(tenant);
    const { productId: other } = await fileProduct(tenant);
    const userId = randomUUID();
    await follow(tenant, { productId, userId, paidAt: PAID });
    await follow(tenant, { productId, userId, paidAt: null }, { now: days(3) });

    expect(
      await inTenant(tenant, (ctx) => productAccessOf(ctx, userId, [productId, other, 'x'])),
    ).toEqual([{ productId, source: 'purchase', grantedAt: PAID, accessUntil: days(3) }]);
    expect(await inTenant(tenant, (ctx) => productAccessOf(ctx, 'x', [productId]))).toEqual([]);
    expect(
      await inTenant(randomUUID(), (ctx) => productAccessOf(ctx, userId, [productId])),
    ).toEqual([]);
  });
});

describe("a student's products in the panel (ADR 0038)", () => {
  it('lists every access with its product, newest first, and counts those that last', async () => {
    const tenant = randomUUID();
    const [ola, jan] = [randomUUID(), randomUUID()];
    const { productId } = await fileProduct(tenant);
    const bought = (await fileProduct(tenant)).productId;
    await inTenant(tenant, (ctx) =>
      grantProductAccess(ctx, recordingBus(), { productId, userId: ola }, PAID),
    );
    await follow(tenant, { productId: bought, userId: ola, paidAt: days(1) });
    await follow(tenant, { productId: bought, userId: ola, paidAt: null }, { now: days(2) });

    const accesses = await inTenant(tenant, (ctx) => studentProductAccesses(ctx, ola));
    const counts = await inTenant(tenant, (ctx) => lastingProductCounts(ctx, [ola, jan], days(3)));

    expect(accesses).toEqual([
      {
        productId: bought,
        title: 'Ebook',
        kind: 'file',
        source: 'purchase',
        grantedAt: days(1),
        accessUntil: days(2),
      },
      {
        productId,
        title: 'Ebook',
        kind: 'file',
        source: 'manual',
        grantedAt: PAID,
        accessUntil: null,
      },
    ]);
    expect(counts).toEqual(new Map([[ola, 1]]));
    expect(await inTenant(tenant, (ctx) => studentProductAccesses(ctx, 'nie-uuid'))).toEqual([]);
    expect(await inTenant(randomUUID(), (ctx) => studentProductAccesses(ctx, ola))).toEqual([]);
    expect(await inTenant(tenant, (ctx) => lastingProductCounts(ctx, []))).toEqual(new Map());
  });
});

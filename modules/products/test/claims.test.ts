import { randomUUID } from 'node:crypto';
import type { TenantContext } from '@openeduro/platform';
import { expectTenantIsolation } from '@openeduro/testing';
import { describe, expect, it } from 'vitest';
import {
  FREE_CLAIMS_PER_EMAIL_HOUR,
  FREE_CLAIMS_PER_HOUR,
  ProductError,
  ProductFreeClaim,
  addProductFile,
  confirmFreeClaim,
  requestFreeClaim,
  setProductStatus,
  updateProduct,
  type NewProductInput,
} from '../src/index';
import { PLN, product, productsDatabase, storedFile } from './harness';

const { orm, inTenant } = productsDatabase();

const NOW = new Date('2027-01-04T12:00:00Z');
const HOUR = 60 * 60 * 1000;
const hours = (count: number) => new Date(NOW.getTime() + count * HOUR);

const codeOf = (work: Promise<unknown>) =>
  work.then(
    () => 'resolved',
    (error: unknown) => (error instanceof ProductError ? error.code : error),
  );

/** An active file product of `tenantId`, free unless priced. */
async function activeProduct(
  tenantId: string,
  fields: Partial<NewProductInput> = {},
): Promise<string> {
  return inTenant(tenantId, async (ctx) => {
    const id = await product(ctx, { kind: 'file', price: PLN(0), leadMagnet: true, ...fields });
    await addProductFile(ctx, id, { fileId: await storedFile(ctx) });
    await setProductStatus(ctx, id, 'active');
    return id;
  });
}

const request = (
  tenantId: string,
  productId: string,
  { email = 'ola@example.com', now = NOW }: { email?: string; now?: Date } = {},
) =>
  inTenant(tenantId, (ctx) => requestFreeClaim(ctx, { productId, email, name: 'Ola Nowak', now }));

const confirm = (tenantId: string, token: string, now = NOW) =>
  inTenant(tenantId, (ctx) => confirmFreeClaim(ctx, token, now));

const tokenOf = async (work: Promise<{ status: string; token?: string }>) => {
  const result = await work;
  if (result.status !== 'confirm' || !result.token) throw new Error('No confirmation asked');
  return result.token;
};

describe('free claims with double opt-in (lead magnets, PLAN 3)', () => {
  it('asks to confirm the email, keeping only a hash of the link, and confirms it once', async () => {
    const tenant = randomUUID();
    const productId = await activeProduct(tenant);

    const token = await tokenOf(request(tenant, productId, { email: ' Ola@Example.com ' }));
    expect(token.length).toBeGreaterThanOrEqual(40);
    const stored = await inTenant(tenant, ({ em }: TenantContext) =>
      em.find(ProductFreeClaim, { product: productId }),
    );
    expect(stored).toHaveLength(1);
    expect(JSON.stringify(stored)).not.toContain(token);

    expect(await confirm(tenant, token, hours(23))).toEqual({
      productId,
      email: 'ola@example.com',
      name: 'Ola Nowak',
    });
    // Used.
    expect(await confirm(tenant, token, hours(23))).toBeNull();
  });

  it('confirms nothing for an expired, unknown or foreign link, nor for a product no longer free', async () => {
    const tenant = randomUUID();
    const productId = await activeProduct(tenant);
    const expired = await tokenOf(request(tenant, productId));
    const foreign = await tokenOf(request(tenant, productId, { email: 'ewa@example.com' }));
    const repriced = await tokenOf(request(tenant, productId, { email: 'jan@example.com' }));

    expect(await confirm(tenant, expired, hours(24))).toBeNull();
    expect(await confirm(randomUUID(), foreign)).toBeNull();
    expect(await confirm(tenant, 'not-a-token')).toBeNull();
    expect(await confirm(tenant, '')).toBeNull();
    expect(await confirm(tenant, 'x'.repeat(10_000))).toBeNull();

    await inTenant(tenant, (ctx) =>
      updateProduct(ctx, productId, {
        title: 'Planner',
        slug: `planner-${productId.slice(0, 8)}`,
        description: null,
        price: PLN(100),
        leadMagnet: false,
        requireConfirmation: true,
        saleStartsAt: null,
        saleEndsAt: null,
        longDescription: null,
        promo: null,
      }),
    );
    expect(await confirm(tenant, repriced)).toBeNull();
  });

  it(`takes at most ${FREE_CLAIMS_PER_EMAIL_HOUR} claims an hour for one email across products`, async () => {
    const tenant = randomUUID();
    const email = `bomb-${randomUUID()}@example.com`;
    for (let index = 0; index < FREE_CLAIMS_PER_EMAIL_HOUR; index += 1) {
      await request(tenant, await activeProduct(tenant), { email });
    }
    expect(await codeOf(request(tenant, await activeProduct(tenant), { email }))).toBe(
      'too-many-claims',
    );
    // Another email is not held back.
    await request(tenant, await activeProduct(tenant), { email: `other-${email}` });
  });

  it('gives at once when the product asks for no confirmation', async () => {
    const tenant = randomUUID();
    const productId = await activeProduct(tenant, { requireConfirmation: false });

    expect(await request(tenant, productId)).toEqual({ status: 'grant' });
  });

  it(`takes at most ${FREE_CLAIMS_PER_HOUR} claims of a product per email within an hour`, async () => {
    const tenant = randomUUID();
    const productId = await activeProduct(tenant, { requireConfirmation: false });
    const other = await activeProduct(tenant);

    for (let index = 0; index < FREE_CLAIMS_PER_HOUR; index += 1) {
      await request(tenant, productId, { now: hours(index / 10) });
    }
    expect(
      await codeOf(request(tenant, productId, { email: 'OLA@example.com', now: hours(0.5) })),
    ).toBe('too-many-claims');
    // Another email, another product, or an hour later.
    await request(tenant, productId, { email: 'ewa@example.com', now: hours(0.5) });
    await request(tenant, other, { now: hours(0.5) });
    await request(tenant, productId, { now: hours(1) });
  });

  it('claims only a free product that is for sale', async () => {
    const tenant = randomUUID();
    const paid = await activeProduct(tenant, { price: PLN(100), leadMagnet: false });
    const draft = await inTenant(tenant, (ctx) => product(ctx, { kind: 'file', price: PLN(0) }));
    const ended = await activeProduct(tenant, { saleEndsAt: NOW, saleStartsAt: hours(-1) });

    expect(await codeOf(request(tenant, paid))).toBe('not-for-sale');
    expect(await codeOf(request(tenant, draft))).toBe('not-for-sale');
    expect(await codeOf(request(tenant, ended))).toBe('not-for-sale');
    expect(await codeOf(request(tenant, randomUUID()))).toBe('not-found');
    expect(await codeOf(request(randomUUID(), paid))).toBe('not-found');
  });

  it('isolates claims between platforms (CLAUDE.md invariant 3)', async () => {
    const owner = randomUUID();
    const productId = await inTenant(owner, (ctx) => product(ctx, { kind: 'file' }));
    await expectTenantIsolation({
      orm: orm(),
      entity: ProductFreeClaim,
      owner,
      makeData: () => ({
        product: productId,
        email: 'ola@example.com',
        name: 'Ola',
        createdAt: new Date(),
      }),
    });
  });
});

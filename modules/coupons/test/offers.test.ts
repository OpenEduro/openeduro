import { randomUUID } from 'node:crypto';
import { expectTenantIsolation } from '@openeduro/testing';
import { describe, expect, it } from 'vitest';
import { CouponOffer, offersFor, offersOf, setOffers } from '../src/index';
import { COURSE, EBOOK, couponsDatabase } from './harness';

const { orm, inTenant } = couponsDatabase();

const MAIN = { kind: 'course', refId: COURSE } as const;
const CONSULTATIONS = '33333333-3333-4333-8333-333333333333';
const ebookOffer = {
  kind: 'product',
  refId: EBOOK,
  amount: 2_900,
  currency: 'PLN',
  description: 'Codzienne ćwiczenia do kursu (PDF)',
} as const;
const consultationsOffer = {
  kind: 'product',
  refId: CONSULTATIONS,
  amount: 63_000,
  currency: 'PLN',
  description: null,
} as const;

describe('offers "Dodaj do koszyka teraz" (D5, ADR 0034)', () => {
  it('keeps at most two offers of a course or product, in their order, replacing the earlier ones', async () => {
    const tenant = randomUUID();
    const saved = await inTenant(tenant, (ctx) =>
      setOffers(ctx, MAIN, [ebookOffer, consultationsOffer]),
    );
    expect(saved).toEqual([
      { main: MAIN, ...ebookOffer },
      { main: MAIN, ...consultationsOffer },
    ]);
    expect(await inTenant(tenant, (ctx) => offersOf(ctx, MAIN))).toEqual(saved);
    await inTenant(tenant, (ctx) => setOffers(ctx, MAIN, [consultationsOffer]));
    expect(await inTenant(tenant, (ctx) => offersOf(ctx, MAIN))).toEqual([
      { main: MAIN, ...consultationsOffer },
    ]);
    await inTenant(tenant, (ctx) => setOffers(ctx, MAIN, []));
    expect(await inTenant(tenant, (ctx) => offersOf(ctx, MAIN))).toEqual([]);
  });

  it('refuses a third offer, the item itself, an item twice or a price below 1', async () => {
    const tenant = randomUUID();
    const refuse = (offers: Parameters<typeof setOffers>[2], code?: string) =>
      expect(inTenant(tenant, (ctx) => setOffers(ctx, MAIN, offers))).rejects.toMatchObject(
        code ? { code } : {},
      );
    await refuse([ebookOffer, consultationsOffer, { ...ebookOffer, refId: randomUUID() }]);
    await refuse([{ ...ebookOffer, kind: 'course', refId: COURSE }], 'invalid-offer');
    await refuse([ebookOffer, ebookOffer], 'invalid-offer');
    await refuse([{ ...ebookOffer, amount: 0 }]);
    await refuse([{ ...ebookOffer, description: 'x'.repeat(201) }]);
  });

  it('lists the offers of the cart’s items, by the cart’s order', async () => {
    const tenant = randomUUID();
    const other = { kind: 'product', refId: randomUUID() } as const;
    await inTenant(tenant, async (ctx) => {
      await setOffers(ctx, MAIN, [ebookOffer]);
      await setOffers(ctx, other, [consultationsOffer]);
    });
    expect(await inTenant(tenant, (ctx) => offersFor(ctx, [other, MAIN]))).toEqual([
      { main: other, ...consultationsOffer },
      { main: MAIN, ...ebookOffer },
    ]);
    expect(await inTenant(tenant, (ctx) => offersFor(ctx, []))).toEqual([]);
    expect(await inTenant(randomUUID(), (ctx) => offersFor(ctx, [MAIN]))).toEqual([]);
  });

  it('isolates offers between platforms', async () => {
    await expectTenantIsolation({
      orm: orm(),
      entity: CouponOffer,
      makeData: () => ({
        mainKind: 'course',
        mainRefId: randomUUID(),
        kind: 'product',
        refId: randomUUID(),
        amount: 100,
        currency: 'PLN',
        position: 0,
      }),
    });
  });
});

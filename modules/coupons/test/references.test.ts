import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createCoupon, endCoupon, itemReferences, setOffers } from '../src/index';
import { COURSE, DAY_MS, EBOOK, NOW, couponInput, couponsDatabase } from './harness';

// ADR 0035: what keeps a course or product from being deleted, named for the panel.

const { inTenant } = couponsDatabase();

describe('item references (ADR 0035)', () => {
  it('names the coupons that have not ended and the offers that hold the item', async () => {
    const tenant = randomUUID();
    const course = { kind: 'course', refId: COURSE } as const;
    const ebook = { kind: 'product', refId: EBOOK } as const;
    await inTenant(tenant, async (ctx) => {
      await createCoupon(
        ctx,
        couponInput({ code: 'KURS', appliesTo: 'items', items: [course] }),
        NOW,
      );
      const ended = await createCoupon(
        ctx,
        couponInput({ code: 'STARY', appliesTo: 'items', items: [course] }),
        NOW,
      );
      await endCoupon(ctx, ended.id, NOW);
      // A coupon for everything names no item.
      await createCoupon(ctx, couponInput({ code: 'WSZYSTKO' }), NOW);
      await setOffers(ctx, course, [
        { kind: 'product', refId: EBOOK, amount: 2_900, currency: 'PLN', description: null },
      ]);
    });
    const later = new Date(NOW.getTime() + DAY_MS);

    expect(await inTenant(tenant, (ctx) => itemReferences(ctx, course, later))).toEqual({
      coupons: ['KURS'],
      offers: 1,
    });
    // An item offered with another one is held by that offer too.
    expect(await inTenant(tenant, (ctx) => itemReferences(ctx, ebook, later))).toEqual({
      coupons: [],
      offers: 1,
    });
    expect(
      await inTenant(tenant, (ctx) =>
        itemReferences(ctx, { kind: 'product', refId: randomUUID() }, later),
      ),
    ).toEqual({ coupons: [], offers: 0 });
  });
});

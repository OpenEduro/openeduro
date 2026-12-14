import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { couponUsePaid, createCoupon, exportCoupons, redeemCoupon, setOffers } from '../src/index';
import { COURSE, EBOOK, NOW, couponInput, couponsDatabase, lines } from './harness';

const { inTenant } = couponsDatabase();

describe('coupons in the platform’s data export (D7, ADR 0015)', () => {
  it('exports every coupon with its uses, and the offers, and nothing of another platform', async () => {
    const tenant = randomUUID();
    const orderId = randomUUID();
    await inTenant(tenant, async (ctx) => {
      await createCoupon(ctx, couponInput({ emails: ['marta@example.com'] }), NOW);
      await redeemCoupon(ctx, {
        code: 'WIOSNA20',
        lines: lines(),
        buyer: { userId: 'user-marta', email: 'marta@example.com' },
        orderId,
        now: NOW,
      });
      await couponUsePaid(ctx, orderId);
      await setOffers(ctx, { kind: 'course', refId: COURSE }, [
        { kind: 'product', refId: EBOOK, amount: 2_900, currency: 'PLN', description: null },
      ]);
    });

    expect(await inTenant(tenant, exportCoupons)).toEqual({
      coupons: [
        expect.objectContaining({
          code: 'WIOSNA20',
          emails: ['marta@example.com'],
          uses: [
            {
              orderId,
              userId: 'user-marta',
              email: 'marta@example.com',
              status: 'paid',
              discount: 10_520,
              createdAt: NOW,
            },
          ],
        }),
      ],
      offers: [
        {
          main: { kind: 'course', refId: COURSE },
          kind: 'product',
          refId: EBOOK,
          amount: 2_900,
          currency: 'PLN',
          description: null,
        },
      ],
    });
    expect(await inTenant(randomUUID(), exportCoupons)).toEqual({ coupons: [], offers: [] });
  });
});

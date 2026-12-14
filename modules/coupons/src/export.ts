import type { TenantContext } from '@openeduro/platform';
import { detailOf, type CouponDetail } from './coupons';
import { Coupon, CouponUse } from './entity';
import { allOffers, type CartOffer } from './offers';

/** A use of a coupon as the export holds it. */
export interface ExportedCouponUse {
  orderId: string;
  userId: string;
  email: string;
  status: string;
  discount: number;
  createdAt: Date;
}

/** A coupon in the platform's data export (D7, ADR 0015): its fields and every use, given back or not. */
export interface ExportedCoupon extends Omit<CouponDetail, 'uses'> {
  uses: ExportedCouponUse[];
}

export interface CouponsExport {
  coupons: ExportedCoupon[];
  offers: CartOffer[];
}

/** Every coupon of the platform with its uses, newest first, and every offer, for the data export. */
export async function exportCoupons(context: TenantContext): Promise<CouponsExport> {
  const { em } = context;
  const now = new Date();
  const rows = await em.find(Coupon, {}, { orderBy: { createdAt: 'desc', code: 'asc' } });
  const uses = rows.length
    ? await em.find(
        CouponUse,
        { coupon: { $in: rows.map((row) => row.id) } },
        { orderBy: { createdAt: 'asc', id: 'asc' } },
      )
    : [];
  const byCoupon = new Map<string, ExportedCouponUse[]>();
  for (const { coupon, orderId, userId, email, status, discount, createdAt } of uses) {
    byCoupon.set(coupon.id, [
      ...(byCoupon.get(coupon.id) ?? []),
      { orderId, userId, email, status, discount, createdAt },
    ]);
  }
  return {
    coupons: rows.map((row) => ({ ...detailOf(row, 0, now), uses: byCoupon.get(row.id) ?? [] })),
    offers: await allOffers(context),
  };
}

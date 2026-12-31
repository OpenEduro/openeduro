import type { TenantContext } from '@openeduro/platform';
import { Coupon, CouponOffer } from './entity';
import type { ItemRef } from './offers';

/** What still names a course or product (ADR 0035): coupons that have not ended, and offers. */
export interface ItemReferences {
  /** The codes of the coupons chosen for the item that have not ended at the time asked. */
  coupons: string[];
  /** Offers made with the item, or of it with another item. */
  offers: number;
}

/**
 * The coupons and offers that name an item, so the panel can refuse deleting it and say why. An ended coupon names
 * nothing any more: it cannot be used, and coupons are never deleted. Codes given to single people (ADR 0053) do not count.
 */
export async function itemReferences(
  { em }: TenantContext,
  item: ItemRef,
  now: Date = new Date(),
): Promise<ItemReferences> {
  // A platform has tens of coupons: those chosen for items are read and checked here.
  const chosen = await em.find(
    Coupon,
    { appliesTo: 'items', userId: null, $or: [{ endsAt: null }, { endsAt: { $gt: now } }] },
    { orderBy: { code: 'asc' } },
  );
  const coupons = chosen
    .filter((coupon) =>
      coupon.items.some((each) => each.kind === item.kind && each.refId === item.refId),
    )
    .map((coupon) => coupon.code);
  const offers = await em.count(CouponOffer, {
    $or: [
      { mainKind: item.kind, mainRefId: item.refId },
      { kind: item.kind, refId: item.refId },
    ],
  });
  return { coupons, offers };
}

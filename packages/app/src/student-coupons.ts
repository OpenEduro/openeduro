import { personalCoupons, type AppliesTo, type DiscountKind } from '@openeduro/coupons';
import { coursePrice } from '@openeduro/courses';
import { ownsCourse } from '@openeduro/enrolments';
import { hasProductAccess, productSale } from '@openeduro/products';
import type { TenantContext } from '@openeduro/platform';
import { saleItems, type CatalogKind, type CatalogRef } from './catalog';

/** A course or product a student's own code works for: `?add=<kind>:<slug>` puts it in the cart. */
export interface StudentCouponItem {
  kind: CatalogKind;
  title: string;
  slug: string;
}

/** A code given to one student (ADR 0053), as the student area shows it. */
export interface StudentCoupon {
  code: string;
  kind: DiscountKind;
  value: number;
  currency: string | null;
  appliesTo: AppliesTo;
  /** The items it works for, when `appliesTo` is `items`; empty otherwise. */
  items: StudentCouponItem[];
  endsAt: Date | null;
}

/** The item as it is sold now, or null when it is not for sale or the student has it for good. */
async function wantedItem(
  context: TenantContext,
  userId: string,
  ref: CatalogRef,
): Promise<StudentCouponItem | null> {
  const [sold] = (await saleItems(context, [ref])).items;
  if (!sold) return null;
  const { kind, id } = ref;
  const [owned, sale] =
    kind === 'course'
      ? [await ownsCourse(context, userId, id), await coursePrice(context, id)]
      : [await hasProductAccess(context, id, userId), await productSale(context, id)];
  return owned || !sale ? null : { kind, title: sold.title, slug: sale.slug };
}

/**
 * The student's own codes they can use now, the soonest to end first. A code for chosen items is left out once none of
 * them is for sale or the student has them all: there is nothing left to use it on.
 */
export async function studentCoupons(
  context: TenantContext,
  userId: string,
  now: Date = new Date(),
): Promise<StudentCoupon[]> {
  const shown: StudentCoupon[] = [];
  // One read after another: they share the transaction's connection.
  for (const coupon of await personalCoupons(context, userId, now)) {
    const items: StudentCouponItem[] = [];
    for (const { kind, refId } of coupon.items) {
      const item = await wantedItem(context, userId, { kind, id: refId });
      if (item) items.push(item);
    }
    if (coupon.appliesTo === 'items' && items.length === 0) continue;
    const { code, kind, value, currency, appliesTo, endsAt } = coupon;
    shown.push({ code, kind, value, currency, appliesTo, items, endsAt });
  }
  return shown;
}

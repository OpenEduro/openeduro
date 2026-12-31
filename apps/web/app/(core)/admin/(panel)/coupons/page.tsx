import { listCoupons } from '@openeduro/coupons';
import { withTenant } from '@openeduro/db';
import type { TenantContext } from '@openeduro/platform';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { getAuth } from '../../../../../lib/auth';
import { calendarDay } from '../../../../../lib/calendar';
import { pageCount } from '../../../../../lib/course-forms';
import {
  COUPON_LIST_PAGE_SIZE,
  couponListParams,
  type CouponListState,
} from '../../../../../lib/coupon-forms';
import { getOrm } from '../../../../../lib/db';
import { platformTimeZone, requirePlatform } from '../../../../../lib/platform';
import { catalogItems } from '../offers/load';
import { CouponList, type CouponItemOption, type CouponRow } from './coupon-list';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.coupons');
  return { title: t('title') };
}

/** The requested page of the list; a page past the end (an old link) shows the last one. */
async function listPage(context: TenantContext, state: CouponListState) {
  const options = {
    ...(state.status === 'personal'
      ? { personal: true }
      : state.status === 'all'
        ? {}
        : { status: state.status }),
    ...(state.query ? { query: state.query } : {}),
    pageSize: COUPON_LIST_PAGE_SIZE,
  };
  const first = await listCoupons(context, { ...options, page: state.page });
  const last = pageCount(first.total, COUPON_LIST_PAGE_SIZE);
  if (state.page <= last) return { ...first, page: state.page };
  return { ...(await listCoupons(context, { ...options, page: last })), page: last };
}

/** The platform's courses and products a coupon may name, by title. */
async function itemOptions(context: TenantContext): Promise<CouponItemOption[]> {
  const items = await catalogItems(context);
  return items.map((item) => ({ kind: item.kind, refId: item.id, title: item.title }));
}

/**
 * Mockup Coupons (PLAN 3, ADR 0034), "Sprzedaż › Kupony": the platform's coupons with the status tabs, search and
 * pages in the address, read on the server. "Nowy kupon" and "Zakończ teraz" open dialogs. Owners and admins only.
 */
export default async function CouponsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { tenantId, profile } = await requirePlatform();
  if (!(await getAuth().canManageOrganization(await headers()))) notFound();
  const state = couponListParams(await searchParams);
  const timeZone = platformTimeZone(profile);
  const list = await withTenant(await getOrm(), tenantId, async (em) => {
    const context = { em, tenantId };
    const found = await listPage(context, state);
    // Whether the platform has any coupon, its own or a funnel's: none shows the empty state.
    const own = await listCoupons(context, { page: 1, pageSize: 1 });
    const personal = await listCoupons(context, { personal: true, page: 1, pageSize: 1 });
    return {
      ...found,
      couponTotal: own.total + personal.total,
      items: await itemOptions(context),
    };
  });
  const rows: CouponRow[] = list.coupons.map((coupon) => ({
    id: coupon.id,
    code: coupon.code,
    kind: coupon.kind,
    value: coupon.value,
    currency: coupon.currency,
    appliesTo: coupon.appliesTo,
    items: coupon.items,
    emails: coupon.emails?.length ?? 0,
    startsAt: calendarDay(coupon.startsAt, timeZone),
    endsAt: coupon.endsAt ? calendarDay(coupon.endsAt, timeZone) : null,
    usesMax: coupon.usesMax,
    uses: coupon.uses,
    status: coupon.status,
  }));
  return (
    <CouponList
      rows={rows}
      total={list.total}
      couponTotal={list.couponTotal}
      state={{ ...state, page: list.page }}
      items={list.items}
      today={calendarDay(new Date(), timeZone)}
      currency={profile.currency ?? 'PLN'}
    />
  );
}

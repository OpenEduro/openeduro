import { UniqueConstraintViolationException, type InferEntity } from '@mikro-orm/core';
import type { TenantContext } from '@openeduro/platform';
import { Coupon, CouponUse } from './entity';
import { CouponError, isId } from './errors';
import {
  APPLIES_TO,
  couponStatus,
  PENDING_USE_MS,
  type DiscountRule,
  type AppliesTo,
  type CouponStatus,
  type Currency,
  type DiscountKind,
  type ItemKind,
} from './rules';
import {
  COUPON_LIST_SCHEMA,
  COUPON_SCHEMA,
  type CouponListOptions,
  type NewCouponInput,
} from './schemas';

export type CouponRow = InferEntity<typeof Coupon>;

/** A coupon as the Coupons screen shows it. */
export interface CouponDetail {
  id: string;
  code: string;
  kind: DiscountKind;
  value: number;
  currency: Currency | null;
  appliesTo: AppliesTo;
  items: { kind: ItemKind; refId: string }[];
  /** Null for everyone. */
  emails: string[] | null;
  startsAt: Date;
  endsAt: Date | null;
  usesMax: number | null;
  perPerson: number;
  minimumAmount: number | null;
  status: CouponStatus;
  /** Uses counted against its limit now: paid orders, and pending ones younger than 24 hours (D4). */
  uses: number;
  createdAt: Date;
}

/** The uses that count against a coupon's limits at `now` (D4). */
export const countedUses = (now: Date) => ({
  $or: [
    { status: 'paid' },
    { status: 'pending', createdAt: { $gt: new Date(now.getTime() - PENDING_USE_MS) } },
  ],
});

const currencyOf = (value: string | null | undefined): Currency | null =>
  value === 'PLN' || value === 'EUR' ? value : null;

const appliesToOf = (value: string): AppliesTo =>
  APPLIES_TO.find((scope) => scope === value) ?? 'items';

/** What decides the coupon's discount on a cart. */
export const ruleOf = (row: CouponRow): DiscountRule => ({
  kind: row.kind === 'amount' ? 'amount' : 'percent',
  value: row.value,
  currency: currencyOf(row.currency),
  appliesTo: appliesToOf(row.appliesTo),
  items: row.items,
  minimumAmount: row.minimumAmount ?? null,
});

export function detailOf(row: CouponRow, uses: number, now: Date): CouponDetail {
  return {
    id: row.id,
    code: row.code,
    ...ruleOf(row),
    items: [...row.items],
    emails: row.emails ?? null,
    startsAt: row.startsAt,
    endsAt: row.endsAt ?? null,
    usesMax: row.usesMax ?? null,
    perPerson: row.perPerson,
    status: couponStatus({ startsAt: row.startsAt, endsAt: row.endsAt ?? null }, now),
    uses,
    createdAt: row.createdAt,
  };
}

/** How many counted uses each coupon has, in one query. */
async function usesOf(
  { em }: TenantContext,
  ids: readonly string[],
  now: Date,
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  if (ids.length === 0) return counts;
  const uses = await em.find(
    CouponUse,
    { coupon: { $in: [...ids] }, ...countedUses(now) },
    { fields: ['coupon'] },
  );
  for (const use of uses) counts.set(use.coupon.id, (counts.get(use.coupon.id) ?? 0) + 1);
  return counts;
}

/** "Utwórz kupon" (mockup Coupons): a new coupon of the platform; its code must be the platform's only one. */
export async function createCoupon(
  context: TenantContext,
  input: NewCouponInput,
  now: Date = new Date(),
): Promise<CouponDetail> {
  const coupon = COUPON_SCHEMA.parse(input);
  const { em, tenantId } = context;
  if ((await em.count(Coupon, { code: coupon.code })) > 0) throw new CouponError('code-taken');
  const row = em.create(Coupon, { tenantId, ...coupon });
  try {
    await em.flush();
  } catch (error) {
    // Created meanwhile by another request.
    if (error instanceof UniqueConstraintViolationException) throw new CouponError('code-taken');
    throw error;
  }
  return detailOf(row, 0, now);
}

/** The coupon, or null when the platform has none with this id. */
export async function getCoupon(
  context: TenantContext,
  id: string,
  now: Date = new Date(),
): Promise<CouponDetail | null> {
  if (!isId(id)) return null;
  const row = await context.em.findOne(Coupon, { id });
  if (!row) return null;
  return detailOf(row, (await usesOf(context, [row.id], now)).get(row.id) ?? 0, now);
}

/**
 * The Coupons list (mockup Coupons): newest first, by status and by a part of the code, a page at a time. A platform
 * has tens of coupons, so they are filtered in memory: the status depends on the moment.
 */
export async function listCoupons(
  context: TenantContext,
  options: CouponListOptions = {},
  now: Date = new Date(),
): Promise<{ coupons: CouponDetail[]; total: number }> {
  const { status, query, page, pageSize } = COUPON_LIST_SCHEMA.parse(options);
  const rows = await context.em.find(Coupon, {}, { orderBy: { createdAt: 'desc', code: 'asc' } });
  const search = query?.toUpperCase() ?? '';
  const matching = rows.filter(
    (row) =>
      row.code.includes(search) &&
      (!status ||
        couponStatus({ startsAt: row.startsAt, endsAt: row.endsAt ?? null }, now) === status),
  );
  const shown = matching.slice((page - 1) * pageSize, page * pageSize);
  const uses = await usesOf(
    context,
    shown.map((row) => row.id),
    now,
  );
  return {
    coupons: shown.map((row) => detailOf(row, uses.get(row.id) ?? 0, now)),
    total: matching.length,
  };
}

/** "Zakończ teraz": the coupon ends at this moment (an earlier end stays), and takes no more uses. */
export async function endCoupon(
  context: TenantContext,
  id: string,
  now: Date = new Date(),
): Promise<CouponDetail> {
  const row = isId(id) ? await context.em.findOne(Coupon, { id }) : null;
  if (!row) throw new CouponError('not-found');
  if (!row.endsAt || row.endsAt.getTime() > now.getTime()) {
    row.endsAt = now;
    await context.em.flush();
  }
  return detailOf(row, (await usesOf(context, [row.id], now)).get(row.id) ?? 0, now);
}

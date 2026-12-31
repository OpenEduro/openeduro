import {
  UniqueConstraintViolationException,
  type FilterQuery,
  type InferEntity,
} from '@mikro-orm/core';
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
  /** Whose personal coupon it is (ADR 0053); null for one the creator made. */
  userId: string | null;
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
    userId: row.userId ?? null,
  };
}

/** How many counted uses each coupon has: counted in the database, a page of coupons at a time. */
async function usesOf(
  { em }: TenantContext,
  ids: readonly string[],
  now: Date,
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  // One count after another: they share the transaction's connection.
  for (const id of ids) {
    counts.set(id, await em.count(CouponUse, { coupon: id, ...countedUses(now) }));
  }
  return counts;
}

/** "Utwórz kupon" (mockup Coupons): a new coupon of the platform; its code must be the platform's only one. */
export async function createCoupon(
  context: TenantContext,
  input: NewCouponInput,
  now: Date = new Date(),
  /** The one person it is for: see `issuePersonalCoupon`. */
  userId: string | null = null,
): Promise<CouponDetail> {
  const coupon = COUPON_SCHEMA.parse(input);
  const { em, tenantId } = context;
  if ((await em.count(Coupon, { code: coupon.code })) > 0) throw new CouponError('code-taken');
  const row = em.create(Coupon, { tenantId, ...coupon, userId });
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

/** The coupons `couponStatus` calls `status` at `now`, as a query. */
function withStatus(status: CouponStatus, now: Date): FilterQuery<CouponRow> {
  if (status === 'expired') return { endsAt: { $lte: now } };
  return {
    $or: [{ endsAt: null }, { endsAt: { $gt: now } }],
    startsAt: status === 'scheduled' ? { $gt: now } : { $lte: now },
  };
}

/**
 * The Coupons list (mockup Coupons): newest first, by status and by a part of the code, a page at a time. The codes
 * given to single people (ADR 0053), one for each, are a list of their own.
 */
export async function listCoupons(
  context: TenantContext,
  options: CouponListOptions = {},
  now: Date = new Date(),
): Promise<{ coupons: CouponDetail[]; total: number }> {
  const { status, query, personal, page, pageSize } = COUPON_LIST_SCHEMA.parse(options);
  // Codes have no NUL, and PostgreSQL refuses one. Plain text for LIKE: `%`, `_` and `\` lose their meaning.
  const search =
    query
      ?.toUpperCase()
      .replaceAll('\u0000', ' ')
      .replace(/[\\%_]/g, '\\$&') ?? '';
  const [rows, total] = await context.em.findAndCount(
    Coupon,
    {
      $and: [
        { userId: personal ? { $ne: null } : null },
        ...(search ? [{ code: { $like: `%${search}%` } }] : []),
        ...(status ? [withStatus(status, now)] : []),
      ],
    },
    {
      orderBy: { createdAt: 'desc', code: 'asc' },
      limit: pageSize,
      offset: (page - 1) * pageSize,
    },
  );
  const uses = await usesOf(
    context,
    rows.map((row) => row.id),
    now,
  );
  return { coupons: rows.map((row) => detailOf(row, uses.get(row.id) ?? 0, now)), total };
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

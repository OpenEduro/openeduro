import { randomInt } from 'node:crypto';
import type { TenantContext } from '@openeduro/platform';
import { z } from 'zod';
import { createCoupon, detailOf, type CouponDetail } from './coupons';
import { Coupon, CouponUse } from './entity';
import { CouponError, isId } from './errors';
import { PERSONAL_COUPON_SCHEMA, type PersonalCouponInput } from './schemas';

// A code for one person, used once (ADR 0053): a funnel gives everybody their own, so none can be passed on.

/** Without the characters people mix up: 0 and O, 1, I and L. */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 10;

const randomCode = (): string =>
  Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join(
    '',
  );

/** Gives the person a new code, valid from `now`. */
export async function issuePersonalCoupon(
  context: TenantContext,
  input: PersonalCouponInput,
  now: Date = new Date(),
): Promise<CouponDetail> {
  const { userId, ...coupon } = PERSONAL_COUPON_SCHEMA.parse(input);
  const limits = { startsAt: now, usesMax: 1, perPerson: 1 };
  for (;;) {
    try {
      return await createCoupon(context, { ...coupon, ...limits, code: randomCode() }, now, userId);
    } catch (error) {
      // One in 800 billion codes: another one is as good.
      if (!(error instanceof CouponError && error.code === 'code-taken')) throw error;
    }
  }
}

/** The person's codes they can still use at `now`, the soonest to end first. */
export async function personalCoupons(
  context: TenantContext,
  userId: string,
  now: Date = new Date(),
): Promise<CouponDetail[]> {
  if (!isId(userId)) return [];
  const { em } = context;
  const rows = await em.find(
    Coupon,
    { userId, startsAt: { $lte: now }, endsAt: { $gt: now } },
    { orderBy: { endsAt: 'asc', code: 'asc' } },
  );
  if (rows.length === 0) return [];
  const paid = await em.find(CouponUse, {
    coupon: { $in: rows.map(({ id }) => id) },
    status: 'paid',
  });
  const used = new Set(paid.map(({ coupon }) => coupon.id));
  return rows.filter(({ id }) => !used.has(id)).map((row) => detailOf(row, 0, now));
}

/** What the person's copy of their data holds of a code. */
export type ExportedPersonalCoupon = Omit<CouponDetail, 'userId' | 'uses' | 'emails'>;

/** Every code the person was given, the oldest first, for the copy of their data (ADR 0041). */
export async function exportPersonalCoupons(
  { em }: TenantContext,
  userId: string,
): Promise<ExportedPersonalCoupon[]> {
  const now = new Date();
  const rows = await em.find(
    Coupon,
    { userId: z.uuid().parse(userId) },
    { orderBy: { createdAt: 'asc', code: 'asc' } },
  );
  return rows.map((row) => {
    const copy: Partial<CouponDetail> = detailOf(row, 0, now);
    delete copy.userId;
    delete copy.uses;
    delete copy.emails;
    return copy as ExportedPersonalCoupon;
  });
}

/** Deletes the codes of a person who deletes their account; one an order used stays with the order. */
export async function deletePersonalCoupons({ em }: TenantContext, userId: string): Promise<void> {
  await em.execute(
    `delete from coupon c where c.user_id = ?
     and not exists (select 1 from coupon_use u where u.coupon_id = c.id)`,
    [z.uuid().parse(userId)],
  );
}

import { randomUUID } from 'node:crypto';
import type { TenantContext } from '@openeduro/platform';
import { describe, expect, it } from 'vitest';
import {
  couponUsePaid,
  createCoupon,
  deletePersonalCoupons,
  exportCoupons,
  exportPersonalCoupons,
  isCouponCode,
  issuePersonalCoupon,
  itemReferences,
  listCoupons,
  personalCoupons,
  quoteCoupon,
  redeemCoupon,
  returnCouponUse,
  type PersonalCouponInput,
} from '../src/index';
import { COURSE, DAY_MS, NOW, couponInput, couponsDatabase, lines } from './harness';

// ADR 0053: a code for one person, used once, as a funnel gives it.

const { inTenant } = couponsDatabase();
const days = (count: number) => new Date(NOW.getTime() + count * DAY_MS);

const issue = (tenant: string, userId: string, fields: Partial<PersonalCouponInput> = {}) =>
  inTenant(tenant, (ctx) =>
    issuePersonalCoupon(
      ctx,
      { userId, kind: 'percent', value: 30, appliesTo: 'all', endsAt: days(3), ...fields },
      NOW,
    ),
  );

const refusal = (work: Promise<unknown>) =>
  work.then(
    () => 'accepted',
    (error: { code?: string }) => error.code,
  );

const buyerOf = (userId: string) => ({ userId, email: `${userId.slice(0, 8)}@example.com` });

const redeem = (ctx: TenantContext, code: string, userId: string, orderId = randomUUID()) =>
  redeemCoupon(ctx, { code, lines: lines(), buyer: buyerOf(userId), orderId, now: NOW });

describe('a personal coupon (ADR 0053)', () => {
  it('gives each person a code of their own, valid from now until its end', async () => {
    const tenant = randomUUID();
    const userId = randomUUID();

    const first = await issue(tenant, userId);
    const second = await issue(tenant, randomUUID());

    expect(isCouponCode(first.code)).toBe(true);
    expect(second.code).not.toBe(first.code);
    expect(first).toMatchObject({
      userId,
      kind: 'percent',
      value: 30,
      startsAt: NOW,
      endsAt: days(3),
      usesMax: 1,
      perPerson: 1,
      status: 'active',
    });
  });

  it('refuses a coupon without sense or an end', async () => {
    const tenant = randomUUID();
    const userId = randomUUID();

    await expect(issue(tenant, userId, { value: 0 })).rejects.toThrow();
    await expect(issue(tenant, userId, { value: 101 })).rejects.toThrow();
    await expect(issue(tenant, userId, { kind: 'amount', value: 500 })).rejects.toThrow();
    await expect(issue(tenant, userId, { endsAt: NOW })).rejects.toThrow();
    await expect(issue(tenant, 'anna@example.com')).rejects.toThrow();
  });

  it('works for its owner alone, and once', async () => {
    const tenant = randomUUID();
    const [owner, other] = [randomUUID(), randomUUID()];
    const { code } = await issue(tenant, owner);

    await inTenant(tenant, async (ctx) => {
      // A cart that does not know its buyer yet shows the discount; the checkout asks again.
      expect(await quoteCoupon(ctx, { code, lines: lines(), now: NOW })).toMatchObject({ code });
      expect(await refusal(redeem(ctx, code, other))).toBe('not-for-you');
      expect(
        await refusal(quoteCoupon(ctx, { code, lines: lines(), buyer: buyerOf(other), now: NOW })),
      ).toBe('not-for-you');
      const orderId = randomUUID();
      await redeem(ctx, code, owner, orderId);
      await couponUsePaid(ctx, orderId);
      expect(await refusal(redeem(ctx, code, owner))).toBe('used-up');
    });
  });

  it('shows a person their codes that can still be used, the soonest to end first', async () => {
    const tenant = randomUUID();
    const userId = randomUUID();
    const later = await issue(tenant, userId, { endsAt: days(9) });
    const sooner = await issue(tenant, userId, {
      endsAt: days(1),
      appliesTo: 'items',
      items: [{ kind: 'course', refId: COURSE }],
    });
    const used = await issue(tenant, userId);
    const started = await issue(tenant, userId, { endsAt: days(5) });
    await issue(tenant, randomUUID());
    const orderId = randomUUID();
    const codes = (now = NOW) =>
      inTenant(tenant, async (ctx) =>
        (await personalCoupons(ctx, userId, now)).map(({ code }) => code),
      );

    await inTenant(tenant, async (ctx) => {
      await redeem(ctx, used.code, userId, orderId);
      await couponUsePaid(ctx, orderId);
      // A checkout nobody paid does not take the code away (ADR 0048).
      await redeem(ctx, started.code, userId);
    });

    expect(await codes()).toEqual([sooner.code, started.code, later.code]);
    expect(await codes(days(2))).toEqual([started.code, later.code]);
    await inTenant(tenant, (ctx) => returnCouponUse(ctx, orderId));
    expect(await codes()).toContain(used.code);
    expect(await inTenant(randomUUID(), (ctx) => personalCoupons(ctx, userId, NOW))).toEqual([]);
  });

  it('keeps personal codes out of the creator’s list, unless asked for', async () => {
    const tenant = randomUUID();
    const personal = await issue(tenant, randomUUID(), {
      appliesTo: 'items',
      items: [{ kind: 'course', refId: COURSE }],
    });
    await inTenant(tenant, async (ctx) => {
      await createCoupon(ctx, couponInput(), NOW);
      const codes = async (options: Parameters<typeof listCoupons>[1]) => {
        const { coupons, total } = await listCoupons(ctx, options, NOW);
        return { codes: coupons.map(({ code }) => code), total };
      };

      expect(await codes({})).toEqual({ codes: ['WIOSNA20'], total: 1 });
      expect(await codes({ status: 'active' })).toEqual({ codes: ['WIOSNA20'], total: 1 });
      expect(await codes({ personal: true })).toEqual({ codes: [personal.code], total: 1 });
      expect(await codes({ personal: true, query: 'WIOSNA' })).toEqual({ codes: [], total: 0 });
      // One person's code is no reason to keep a course from being deleted.
      expect((await itemReferences(ctx, { kind: 'course', refId: COURSE }, NOW)).coupons).toEqual(
        [],
      );
    });
  });

  it('goes with the person’s data: in their copy, and deleted unless an order used it', async () => {
    const tenant = randomUUID();
    const userId = randomUUID();
    const unused = await issue(tenant, userId);
    const used = await issue(tenant, userId);
    await inTenant(tenant, async (ctx) => {
      await redeem(ctx, used.code, userId);
      expect((await exportPersonalCoupons(ctx, userId)).map(({ code }) => code).sort()).toEqual(
        [unused.code, used.code].sort(),
      );
      expect((await exportCoupons(ctx)).coupons).toEqual(
        expect.arrayContaining([expect.objectContaining({ code: unused.code, userId })]),
      );

      await deletePersonalCoupons(ctx, userId);

      const left = await exportCoupons(ctx);
      expect(left.coupons.map(({ code }) => code)).toEqual([used.code]);
      expect(left.coupons[0]?.uses).toHaveLength(1);
    });
  });
});

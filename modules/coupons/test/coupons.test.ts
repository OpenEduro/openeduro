import { randomUUID } from 'node:crypto';
import { expectTenantIsolation } from '@openeduro/testing';
import { describe, expect, it } from 'vitest';
import {
  Coupon,
  CouponUse,
  couponUsePaid,
  createCoupon,
  endCoupon,
  getCoupon,
  listCoupons,
  quoteCoupon,
  redeemCoupon,
  returnCouponUse,
} from '../src/index';
import { COURSE, DAY_MS, EBOOK, NOW, couponInput, couponsDatabase, lines } from './harness';

const { orm, inTenant } = couponsDatabase();

const MARTA = { userId: 'user-marta', email: 'marta@example.com' };
const JAN = { userId: 'user-jan', email: 'jan@example.com' };

const platform = async (fields: Parameters<typeof couponInput>[0] = {}) => {
  const tenant = randomUUID();
  const coupon = await inTenant(tenant, (ctx) => createCoupon(ctx, couponInput(fields), NOW));
  return { tenant, coupon };
};

const redeem = (
  tenant: string,
  buyer = MARTA,
  { code = 'WIOSNA20', now = NOW, orderId = randomUUID() } = {},
) => inTenant(tenant, (ctx) => redeemCoupon(ctx, { code, lines: lines(), buyer, orderId, now }));

describe('creating and listing coupons (mockup Coupons, ADR 0034)', () => {
  it('creates a coupon with its code in capitals, and refuses a code the platform has in any case', async () => {
    const { tenant, coupon } = await platform({ code: ' wiosna20 ' });
    expect(coupon).toMatchObject({
      code: 'WIOSNA20',
      kind: 'percent',
      value: 20,
      appliesTo: 'all',
      status: 'active',
      uses: 0,
      perPerson: 1,
    });
    await expect(
      inTenant(tenant, (ctx) => createCoupon(ctx, couponInput({ code: 'Wiosna20' }), NOW)),
    ).rejects.toMatchObject({ code: 'code-taken' });
    // Another platform has its own codes.
    await expect(
      inTenant(randomUUID(), (ctx) => createCoupon(ctx, couponInput(), NOW)),
    ).resolves.toMatchObject({ code: 'WIOSNA20' });
  });

  it('checks what the form asks for', async () => {
    const refuse = (fields: Parameters<typeof couponInput>[0]) =>
      expect(
        inTenant(randomUUID(), (ctx) => createCoupon(ctx, couponInput(fields), NOW)),
      ).rejects.toThrow();
    await refuse({ code: 'AB' });
    await refuse({ code: 'ZNIŻKA' });
    await refuse({ value: 0 });
    await refuse({ value: 101 });
    await refuse({ value: 12.5 });
    // An amount, or a minimum, needs its currency.
    await refuse({ kind: 'amount', value: 5_000, currency: null });
    await refuse({ minimumAmount: 10_000, currency: null });
    await refuse({ endsAt: new Date(NOW.getTime() - 2 * DAY_MS) });
    await refuse({ perPerson: 0 });
    await refuse({ perPerson: 11 });
    await refuse({ usesMax: 0 });
    await refuse({ appliesTo: 'items', items: [] });
    await refuse({
      emails: Array.from({ length: 101 }, (_, index) => `kursant${index}@example.com`),
    });
    await refuse({ emails: ['not-an-email'] });
    await refuse({ startsAt: 'not-a-date' as never });
  });

  it('takes its window as dates or as ISO strings from a form', async () => {
    const { coupon } = await platform({
      startsAt: '2026-12-01T00:00:00.000Z' as never,
      endsAt: '2026-12-31T00:00:00.000Z' as never,
    });
    expect(coupon).toMatchObject({
      startsAt: new Date('2026-12-01T00:00:00.000Z'),
      endsAt: new Date('2026-12-31T00:00:00.000Z'),
      status: 'active',
    });
  });

  it('keeps chosen items and emails (lowercased, once each)', async () => {
    const { coupon } = await platform({
      kind: 'amount',
      value: 5_000,
      currency: 'PLN',
      appliesTo: 'items',
      items: [
        { kind: 'course', refId: COURSE },
        { kind: 'product', refId: EBOOK },
      ],
      emails: ['Marta@Example.com', 'marta@example.com', 'jan@example.com'],
      minimumAmount: 10_000,
      usesMax: 100,
      perPerson: 2,
    });
    expect(coupon).toMatchObject({
      kind: 'amount',
      value: 5_000,
      currency: 'PLN',
      items: [
        { kind: 'course', refId: COURSE },
        { kind: 'product', refId: EBOOK },
      ],
      emails: ['marta@example.com', 'jan@example.com'],
      minimumAmount: 10_000,
      usesMax: 100,
      perPerson: 2,
    });
  });

  it('lists the platform’s coupons, newest first, by status and code, a page at a time', async () => {
    const tenant = randomUUID();
    const create = (code: string, fields: Parameters<typeof couponInput>[0] = {}) =>
      inTenant(tenant, (ctx) => createCoupon(ctx, couponInput({ code, ...fields }), NOW));
    await create('WIOSNA20');
    await create('LIDER15', { startsAt: new Date(NOW.getTime() + DAY_MS) });
    await create('BLACK30', {
      startsAt: new Date(NOW.getTime() - 3 * DAY_MS),
      endsAt: new Date(NOW.getTime() - DAY_MS),
    });
    const list = (options: Parameters<typeof listCoupons>[1] = {}) =>
      inTenant(tenant, (ctx) => listCoupons(ctx, options, NOW));

    const all = await list();
    expect(all.total).toBe(3);
    expect(all.coupons.map(({ code, status }) => [code, status])).toEqual([
      ['BLACK30', 'expired'],
      ['LIDER15', 'scheduled'],
      ['WIOSNA20', 'active'],
    ]);
    expect((await list({ status: 'scheduled' })).coupons.map(({ code }) => code)).toEqual([
      'LIDER15',
    ]);
    expect((await list({ query: 'wios' })).coupons.map(({ code }) => code)).toEqual(['WIOSNA20']);
    const page = await list({ page: 2, pageSize: 2 });
    expect(page).toMatchObject({ total: 3, coupons: [{ code: 'WIOSNA20' }] });
    expect(await inTenant(randomUUID(), (ctx) => listCoupons(ctx, {}, NOW))).toEqual({
      coupons: [],
      total: 0,
    });
  });

  it('ends a coupon now ("Zakończ teraz"): it is expired and takes no more uses', async () => {
    const { tenant, coupon } = await platform();
    const ended = await inTenant(tenant, (ctx) => endCoupon(ctx, coupon.id, NOW));
    expect(ended).toMatchObject({ status: 'expired', endsAt: NOW });
    await expect(redeem(tenant)).rejects.toMatchObject({ code: 'not-active' });
    // Ending it again leaves its end as it was.
    const later = new Date(NOW.getTime() + DAY_MS);
    expect(await inTenant(tenant, (ctx) => endCoupon(ctx, coupon.id, later))).toMatchObject({
      endsAt: NOW,
    });
    await expect(
      inTenant(randomUUID(), (ctx) => endCoupon(ctx, coupon.id, NOW)),
    ).rejects.toMatchObject({ code: 'not-found' });
    await expect(inTenant(tenant, (ctx) => endCoupon(ctx, 'nope', NOW))).rejects.toMatchObject({
      code: 'not-found',
    });
    expect(await inTenant(randomUUID(), (ctx) => getCoupon(ctx, coupon.id))).toBeNull();
  });
});

describe('using a coupon at checkout (D2, D4)', () => {
  it('quotes its discount on the cart, whatever the case of the code', async () => {
    const { tenant, coupon } = await platform();
    expect(
      await inTenant(tenant, (ctx) =>
        quoteCoupon(ctx, { code: 'wiosna20', lines: lines(), now: NOW }),
      ),
    ).toEqual({ couponId: coupon.id, code: 'WIOSNA20', discounts: [9_940, 580], discount: 10_520 });
  });

  it('refuses a code the platform does not have, or one outside its window', async () => {
    const { tenant } = await platform({
      startsAt: new Date(NOW.getTime() + DAY_MS),
      endsAt: new Date(NOW.getTime() + 3 * DAY_MS),
    });
    const quote = (code: string, now = NOW) =>
      inTenant(tenant, (ctx) => quoteCoupon(ctx, { code, lines: lines(), now }));
    await expect(quote('NIEMA')).rejects.toMatchObject({ code: 'not-found' });
    await expect(quote('źle')).rejects.toMatchObject({ code: 'not-found' });
    await expect(quote('WIOSNA20')).rejects.toMatchObject({ code: 'not-active' });
    await expect(quote('WIOSNA20', new Date(NOW.getTime() + 2 * DAY_MS))).resolves.toMatchObject({
      discount: 10_520,
    });
    await expect(quote('WIOSNA20', new Date(NOW.getTime() + 3 * DAY_MS))).rejects.toMatchObject({
      code: 'not-active',
    });
    // Another platform's code is not found.
    await expect(
      inTenant(randomUUID(), (ctx) =>
        quoteCoupon(ctx, { code: 'WIOSNA20', lines: lines(), now: NOW }),
      ),
    ).rejects.toMatchObject({ code: 'not-found' });
  });

  it('refuses a cart it does not apply to, or below its minimum', async () => {
    const { tenant } = await platform({
      appliesTo: 'courses',
      minimumAmount: 60_000,
      currency: 'PLN',
    });
    await expect(redeem(tenant)).rejects.toMatchObject({ code: 'below-minimum' });
    const other = await platform({
      appliesTo: 'items',
      items: [{ kind: 'course', refId: randomUUID() }],
    });
    await expect(redeem(other.tenant)).rejects.toMatchObject({ code: 'not-applicable' });
  });

  it('is only for the emails on its list, checked when the buyer is known', async () => {
    const { tenant } = await platform({ emails: ['marta@example.com'] });
    // Without the buyer's email the cart shows the discount; the list is never told.
    await expect(
      inTenant(tenant, (ctx) => quoteCoupon(ctx, { code: 'WIOSNA20', lines: lines(), now: NOW })),
    ).resolves.toMatchObject({ discount: 10_520 });
    await expect(redeem(tenant, JAN)).rejects.toMatchObject({ code: 'not-for-you' });
    await expect(
      redeem(tenant, { userId: 'user-marta', email: 'MARTA@example.com' }),
    ).resolves.toMatchObject({ discount: 10_520 });
  });

  it('counts each person’s uses by account and by email', async () => {
    const { tenant } = await platform({ perPerson: 2 });
    await redeem(tenant);
    await redeem(tenant, { userId: MARTA.userId, email: 'marta.other@example.com' });
    // Two uses by her account: a third is refused, by her account or by either of her emails.
    await expect(redeem(tenant)).rejects.toMatchObject({ code: 'used-by-you' });
    await expect(
      redeem(tenant, { userId: 'another-account', email: 'marta.other@example.com' }),
    ).resolves.toBeTruthy();
    await expect(
      redeem(tenant, { userId: 'third-account', email: 'marta.other@example.com' }),
    ).rejects.toMatchObject({ code: 'used-by-you' });
    await expect(
      redeem(tenant, { userId: MARTA.userId, email: 'marta.other@example.com' }),
    ).rejects.toMatchObject({ code: 'used-by-you' });
    // The quote says so as soon as the buyer is known.
    await expect(
      inTenant(tenant, (ctx) =>
        quoteCoupon(ctx, {
          code: 'WIOSNA20',
          lines: lines(),
          buyer: { email: 'Marta.Other@example.com' },
          now: NOW,
        }),
      ),
    ).rejects.toMatchObject({ code: 'used-by-you' });
    await expect(redeem(tenant, JAN)).resolves.toBeTruthy();
  });

  it('counts paid uses and pending ones younger than 24 hours against its total', async () => {
    const { tenant, coupon } = await platform({
      usesMax: 2,
      startsAt: new Date(NOW.getTime() - 10 * DAY_MS),
    });
    const paidOrder = randomUUID();
    await redeem(tenant, MARTA, { orderId: paidOrder, now: new Date(NOW.getTime() - 3 * DAY_MS) });
    await inTenant(tenant, (ctx) => couponUsePaid(ctx, paidOrder));
    // Pending for more than a day: given back.
    await redeem(tenant, JAN, { now: new Date(NOW.getTime() - 2 * DAY_MS) });
    await redeem(tenant, { userId: 'user-ola', email: 'ola@example.com' });
    expect(await inTenant(tenant, (ctx) => getCoupon(ctx, coupon.id, NOW))).toMatchObject({
      uses: 2,
    });
    await expect(
      redeem(tenant, { userId: 'user-ewa', email: 'ewa@example.com' }),
    ).rejects.toMatchObject({ code: 'used-up' });
    // A whole refund gives the use back.
    await inTenant(tenant, (ctx) => returnCouponUse(ctx, paidOrder));
    await expect(
      redeem(tenant, { userId: 'user-ewa', email: 'ewa@example.com' }),
    ).resolves.toBeTruthy();
  });

  it('keeps a paid use counted however old, and marks and returns a use once', async () => {
    const { tenant, coupon } = await platform({
      usesMax: 1,
      startsAt: new Date(NOW.getTime() - 10 * DAY_MS),
    });
    const orderId = randomUUID();
    await redeem(tenant, MARTA, { orderId, now: new Date(NOW.getTime() - 5 * DAY_MS) });
    await inTenant(tenant, async (ctx) => {
      await couponUsePaid(ctx, orderId);
      await couponUsePaid(ctx, orderId);
      // An order without a coupon: nothing happens.
      await couponUsePaid(ctx, randomUUID());
      await returnCouponUse(ctx, randomUUID());
    });
    expect(await inTenant(tenant, (ctx) => getCoupon(ctx, coupon.id, NOW))).toMatchObject({
      uses: 1,
    });
    await inTenant(tenant, (ctx) => returnCouponUse(ctx, orderId));
    // A returned use is not paid again by a late event.
    await inTenant(tenant, (ctx) => couponUsePaid(ctx, orderId));
    expect(await inTenant(tenant, (ctx) => getCoupon(ctx, coupon.id, NOW))).toMatchObject({
      uses: 0,
    });
  });

  it('never gives the last use twice when two checkouts start at once', async () => {
    const { tenant, coupon } = await platform({ usesMax: 1 });
    // The first checkout takes the last use and has not committed yet when the second one starts.
    let commit = () => {};
    const committing = new Promise<void>((resolve) => {
      commit = resolve;
    });
    let taken = () => {};
    const redeemed = new Promise<void>((resolve) => {
      taken = resolve;
    });
    const first = inTenant(tenant, async (ctx) => {
      await redeemCoupon(ctx, {
        code: 'WIOSNA20',
        lines: lines(),
        buyer: MARTA,
        orderId: randomUUID(),
        now: NOW,
      });
      taken();
      await committing;
    });
    await redeemed;
    const second = redeem(tenant, JAN);
    // The second waits for the first's lock; without it, it would not see the first's use and take one too.
    setTimeout(commit, 300);
    await first;
    await expect(second).rejects.toMatchObject({ code: 'used-up' });
    expect(await inTenant(tenant, (ctx) => getCoupon(ctx, coupon.id, NOW))).toMatchObject({
      uses: 1,
    });
  });

  it('isolates coupons and their uses between platforms', async () => {
    const { tenant, coupon } = await platform();
    await expectTenantIsolation({
      orm: orm(),
      entity: Coupon,
      makeData: () => ({
        code: `C${randomUUID().slice(0, 8).toUpperCase()}`,
        kind: 'percent',
        value: 10,
        appliesTo: 'all',
        items: [],
        startsAt: NOW,
        perPerson: 1,
      }),
    });
    await expectTenantIsolation({
      orm: orm(),
      entity: CouponUse,
      owner: tenant,
      makeData: () => ({
        coupon: coupon.id,
        orderId: randomUUID(),
        userId: 'u',
        email: 'a@b.c',
        status: 'pending',
        discount: 1,
      }),
    });
  });
});

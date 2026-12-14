import type { MikroORM } from '@mikro-orm/postgresql';
import { withTenant } from '@openeduro/db';
import type { TenantContext } from '@openeduro/platform';
import { createTestDatabase, type TestDatabase } from '@openeduro/testing';
import { afterAll, beforeAll } from 'vitest';
import { Coupon, CouponOffer, CouponUse, type NewCouponInput } from '../src/index';

/** A fresh database for the test file, with the coupons' tables. */
export function couponsDatabase() {
  let db: TestDatabase | undefined;
  beforeAll(async () => {
    db = await createTestDatabase({ entities: [Coupon, CouponUse, CouponOffer] });
  });
  afterAll(async () => {
    await db?.drop();
  });
  const orm = (): MikroORM => {
    if (!db) throw new Error('The test database is not ready');
    return db.orm;
  };
  const inTenant = <T>(tenantId: string, work: (ctx: TenantContext) => Promise<T>) =>
    withTenant(orm(), tenantId, (em) => work({ em, tenantId }));
  return { orm, inTenant };
}

export const NOW = new Date('2026-12-14T12:00:00Z');
export const DAY_MS = 24 * 60 * 60 * 1000;

/** A 20% coupon for everything, started a day ago, unless said otherwise. */
export const couponInput = (fields: Partial<NewCouponInput> = {}): NewCouponInput => ({
  code: 'WIOSNA20',
  kind: 'percent',
  value: 20,
  currency: null,
  appliesTo: 'all',
  items: [],
  emails: null,
  startsAt: new Date(NOW.getTime() - DAY_MS),
  endsAt: null,
  usesMax: null,
  perPerson: 1,
  minimumAmount: null,
  ...fields,
});

export const COURSE = '11111111-1111-4111-8111-111111111111';
export const EBOOK = '22222222-2222-4222-8222-222222222222';

export const lines = (course = 49_700, ebook = 2_900) => [
  { kind: 'course', refId: COURSE, amount: course, currency: 'PLN' },
  { kind: 'product', refId: EBOOK, amount: ebook, currency: 'PLN' },
];

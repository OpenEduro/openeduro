import { describe, expect, it } from 'vitest';
import {
  BUNDLE_ITEMS_SCHEMA,
  FREE_CLAIM_SCHEMA,
  NEW_PRODUCT_SCHEMA,
  PRODUCT_PRICE_MAX,
  PRODUCT_SCHEMA,
  effectivePrice,
  isOnSale,
  isPromoActive,
} from '../src/index';

const id = () => crypto.randomUUID();

/** The editor's form with every field filled in the simplest way. */
const form = {
  title: 'Ebook: 30 dni nawyków',
  slug: 'ebook-30-dni',
  description: null,
  price: { amount: 5900, currency: 'PLN' },
  leadMagnet: false,
  requireConfirmation: true,
  saleStartsAt: null,
  saleEndsAt: null,
  longDescription: null,
  promo: null,
} as const;

const fails = (input: unknown, path: string) => {
  const result = PRODUCT_SCHEMA.safeParse(input);
  expect(result.success).toBe(false);
  expect(result.error?.issues.map((issue) => issue.path.join('.'))).toContain(path);
};

describe('product rules (mockup ProductEditor)', () => {
  it('takes a new product with only its kind, title and address, as a draft without a price', () => {
    expect(NEW_PRODUCT_SCHEMA.parse({ kind: 'file', title: 'Planner', slug: 'planner' })).toEqual({
      kind: 'file',
      title: 'Planner',
      slug: 'planner',
      description: null,
      price: null,
      leadMagnet: false,
      requireConfirmation: true,
      saleStartsAt: null,
      saleEndsAt: null,
      longDescription: null,
      promo: null,
    });
    // Subscriptions and consultation packages come later.
    expect(NEW_PRODUCT_SCHEMA.safeParse({ kind: 'sub', title: 'Planner', slug: 'p' }).success).toBe(
      false,
    );
  });

  it('checks the title, the address and the short description', () => {
    expect(PRODUCT_SCHEMA.parse({ ...form, title: '  Abc  ' }).title).toBe('Abc');
    fails({ ...form, title: 'Ab' }, 'title');
    fails({ ...form, title: 'x'.repeat(121) }, 'title');
    fails({ ...form, slug: 'Ebook 30' }, 'slug');
    fails({ ...form, slug: 'ebook--30' }, 'slug');
    fails({ ...form, slug: 'x'.repeat(81) }, 'slug');
    expect(
      PRODUCT_SCHEMA.parse({ ...form, description: 'x'.repeat(500) }).description,
    ).toHaveLength(500);
    fails({ ...form, description: 'x'.repeat(501) }, 'description');
  });

  it('takes any whole price from 0 up to what the column holds, in PLN or EUR', () => {
    for (const amount of [0, 1, 99, PRODUCT_PRICE_MAX]) {
      expect(
        PRODUCT_SCHEMA.safeParse({ ...form, price: { amount, currency: 'EUR' } }).success,
      ).toBe(true);
    }
    fails({ ...form, price: { amount: -1, currency: 'PLN' } }, 'price.amount');
    fails({ ...form, price: { amount: 1.5, currency: 'PLN' } }, 'price.amount');
    fails({ ...form, price: { amount: PRODUCT_PRICE_MAX + 1, currency: 'PLN' } }, 'price.amount');
    fails({ ...form, price: { amount: 100, currency: 'USD' } }, 'price.currency');
  });

  it('wants a compare-at price above the price, and installments 2–12 only for a paid product', () => {
    const price = (fields: object) => ({ ...form, price: { ...form.price, ...fields } });
    expect(PRODUCT_SCHEMA.parse(price({ compareAt: 7900, installments: 12 })).price).toEqual({
      amount: 5900,
      currency: 'PLN',
      compareAt: 7900,
      installments: 12,
    });
    fails(price({ compareAt: 5900 }), 'price.compareAt');
    fails(price({ installments: 1 }), 'price.installments');
    fails(price({ installments: 13 }), 'price.installments');
    fails(
      { ...form, price: { amount: 0, currency: 'PLN', installments: 2 } },
      'price.installments',
    );
    // Free now, with the price it had.
    expect(
      PRODUCT_SCHEMA.safeParse({ ...form, price: { amount: 0, currency: 'PLN', compareAt: 4900 } })
        .success,
    ).toBe(true);
  });

  it('gives a lead magnet a price of 0, and ends a sale after it starts', () => {
    const free = { amount: 0, currency: 'PLN' } as const;
    expect(PRODUCT_SCHEMA.safeParse({ ...form, price: free, leadMagnet: true }).success).toBe(true);
    fails({ ...form, leadMagnet: true }, 'price');
    fails({ ...form, price: null, leadMagnet: true }, 'price');

    const start = new Date('2027-01-01T00:00:00Z');
    expect(
      PRODUCT_SCHEMA.safeParse({ ...form, saleStartsAt: start, saleEndsAt: null }).success,
    ).toBe(true);
    fails({ ...form, saleStartsAt: start, saleEndsAt: start }, 'saleEndsAt');
    fails(
      { ...form, saleStartsAt: start, saleEndsAt: new Date('2026-12-31T00:00:00Z') },
      'saleEndsAt',
    );
  });

  it('puts 2–20 different courses and products in a bundle', () => {
    const course = { kind: 'course', refId: id() } as const;
    const product = { kind: 'product', refId: id() } as const;
    expect(BUNDLE_ITEMS_SCHEMA.safeParse([course, product]).success).toBe(true);
    expect(BUNDLE_ITEMS_SCHEMA.safeParse([course]).success).toBe(false);
    expect(BUNDLE_ITEMS_SCHEMA.safeParse([course, course]).success).toBe(false);
    expect(
      BUNDLE_ITEMS_SCHEMA.safeParse(
        Array.from({ length: 21 }, () => ({ kind: 'product', refId: id() })),
      ).success,
    ).toBe(false);
    expect(BUNDLE_ITEMS_SCHEMA.safeParse([course, { kind: 'page', refId: id() }]).success).toBe(
      false,
    );
  });

  it('keeps a claimed email in one form, so the claim limit counts it once', () => {
    const now = new Date();
    expect(
      FREE_CLAIM_SCHEMA.parse({ productId: id(), email: ' Ola@Example.COM ', name: ' Ola ', now }),
    ).toMatchObject({ email: 'ola@example.com', name: 'Ola' });
    expect(
      FREE_CLAIM_SCHEMA.safeParse({ productId: id(), email: 'ola', name: 'Ola', now }).success,
    ).toBe(false);
    expect(
      FREE_CLAIM_SCHEMA.safeParse({ productId: id(), email: 'ola@example.com', name: ' ', now })
        .success,
    ).toBe(false);
  });

  it('sells only an active product with a price, within its sale window', () => {
    const now = new Date('2027-01-10T12:00:00Z');
    const product = {
      status: 'active',
      hasPrice: true,
      saleStartsAt: null,
      saleEndsAt: null,
    } as const;
    expect(isOnSale(product, now)).toBe(true);
    expect(isOnSale({ ...product, status: 'draft' }, now)).toBe(false);
    expect(isOnSale({ ...product, status: 'retired' }, now)).toBe(false);
    expect(isOnSale({ ...product, hasPrice: false }, now)).toBe(false);
    expect(isOnSale({ ...product, saleStartsAt: now }, now)).toBe(true);
    expect(isOnSale({ ...product, saleStartsAt: new Date(now.getTime() + 1) }, now)).toBe(false);
    expect(isOnSale({ ...product, saleEndsAt: new Date(now.getTime() + 1) }, now)).toBe(true);
    expect(isOnSale({ ...product, saleEndsAt: now }, now)).toBe(false);
  });
});

describe('promo price and long description (ADR 0035)', () => {
  const start = new Date('2027-03-01T09:00:00Z');
  const end = new Date('2027-03-03T21:00:00Z');
  const promo = { amount: 4900, startsAt: start, endsAt: end };

  it('takes a promo below the price, above 0, with its end after its start', () => {
    expect(PRODUCT_SCHEMA.parse({ ...form, promo }).promo).toEqual(promo);
    fails({ ...form, promo: { ...promo, amount: 5900 } }, 'promo.amount');
    fails({ ...form, promo: { ...promo, amount: 0 } }, 'promo.amount');
    fails({ ...form, promo: { ...promo, endsAt: start } }, 'promo.endsAt');
  });

  it('refuses a promo without a paid price, and on a lead magnet', () => {
    fails({ ...form, price: null, promo }, 'promo.amount');
    fails({ ...form, price: { amount: 0, currency: 'PLN' }, promo }, 'promo.amount');
    fails(
      { ...form, price: { amount: 0, currency: 'PLN' }, leadMagnet: true, promo },
      'promo.amount',
    );
  });

  it('keeps a promo inside the sale window when one is set', () => {
    const before = new Date('2027-02-28T00:00:00Z');
    const after = new Date('2027-03-04T00:00:00Z');
    expect(
      PRODUCT_SCHEMA.safeParse({ ...form, saleStartsAt: before, saleEndsAt: after, promo }).success,
    ).toBe(true);
    fails({ ...form, saleStartsAt: new Date('2027-03-02T00:00:00Z'), promo }, 'promo.startsAt');
    fails({ ...form, saleEndsAt: new Date('2027-03-02T00:00:00Z'), promo }, 'promo.endsAt');
  });

  it('takes a long description up to its length, empty as none', () => {
    expect(PRODUCT_SCHEMA.parse({ ...form, longDescription: '' }).longDescription).toBeNull();
    expect(
      PRODUCT_SCHEMA.parse({ ...form, longDescription: 'x'.repeat(20_000) }).longDescription,
    ).toHaveLength(20_000);
    fails({ ...form, longDescription: 'x'.repeat(20_001) }, 'longDescription');
  });

  it('applies the promo from its start (inclusive) until its end (exclusive)', () => {
    expect(isPromoActive(promo, new Date(start.getTime() - 1))).toBe(false);
    expect(isPromoActive(promo, start)).toBe(true);
    expect(isPromoActive(promo, end)).toBe(false);
    expect(isPromoActive(null, start)).toBe(false);
  });

  it('sells at the promo, the regular price struck through unless "compare at" is higher', () => {
    const price = { amount: 5900, compareAt: null };
    expect(effectivePrice(price, promo, start)).toEqual({ amount: 4900, compareAt: 5900 });
    expect(effectivePrice({ amount: 5900, compareAt: 9900 }, promo, start)).toEqual({
      amount: 4900,
      compareAt: 9900,
    });
    expect(effectivePrice(price, promo, end)).toEqual(price);
    expect(effectivePrice(price, null, start)).toEqual(price);
  });

  it('never sells above the regular price, whatever wrote the promo', () => {
    const price = { amount: 3900, compareAt: null };
    expect(effectivePrice(price, promo, start)).toEqual(price);
  });

  it('sells nothing archived', () => {
    const state = {
      status: 'active',
      hasPrice: true,
      saleStartsAt: null,
      saleEndsAt: null,
    } as const;
    expect(isOnSale(state, start)).toBe(true);
    expect(isOnSale({ ...state, archived: true }, start)).toBe(false);
  });
});

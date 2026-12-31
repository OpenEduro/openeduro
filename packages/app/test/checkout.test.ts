import { randomBytes, randomUUID } from 'node:crypto';
import {
  addLesson,
  addModule,
  coursesModule,
  createCourse,
  publishCourse,
  setCoursePrice,
} from '@openeduro/courses';
import { CouponUse, couponsModule, createCoupon } from '@openeduro/coupons';
import { withTenant } from '@openeduro/db';
import { filesModule } from '@openeduro/files';
import { testStorage } from '@openeduro/files/testing';
import { organizationModule } from '@openeduro/organization';
import {
  PaymentOrder,
  connectStripe,
  getOrder,
  handleStripeEvent,
  orderPaid,
  orderRefunded,
  paymentsModule,
  receiveStripeEvent,
  refreshPaymentAccount,
  type PaymentDeps,
  StripeUnreachable,
} from '@openeduro/payments';
import { fakeStripe, type FakeStripe } from '@openeduro/payments/testing';
import {
  createProduct,
  productsModule,
  setBundleItems,
  setProductStatus,
} from '@openeduro/products';
import {
  createRegistry,
  createSecretBox,
  usageGate,
  type EventBus,
  type TenantContext,
} from '@openeduro/platform';
import { videoModule, type VideoDeps } from '@openeduro/video';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  CartChangedError,
  cartSale,
  couponUsesModule,
  createCouponForPlatform,
  offerEditor,
  saveOffers,
  startCartCheckout,
} from '../src/index';
import { createPlatformTestDatabase, type PlatformTestDatabase } from './harness';

// PLAN 3 coupons and offers (ADR 0034): the app prices the cart, takes the coupon's discount into payments' items and
// follows the orders for the coupon's uses; neither coupons nor payments reads the other's tables.

let db: PlatformTestDatabase;
let stripe: FakeStripe;
let deps: PaymentDeps;
let bus: EventBus & { emitted: { name: string; payload: unknown }[] };
const box = createSecretBox(randomBytes(32));
const usage = usageGate(createRegistry([]));
const RETURN = 'https://anna.test/checkout/done';
const NOW = new Date();
const DAY_MS = 24 * 60 * 60 * 1000;
const MARTA = { userId: randomUUID(), email: 'marta@example.com', name: 'Marta Nowak' };

beforeAll(async () => {
  db = await createPlatformTestDatabase([
    filesModule({ storage: testStorage }),
    // Courses depend on video; nothing here plays one.
    videoModule({ deps: () => ({}) as VideoDeps }),
    organizationModule,
    coursesModule,
    paymentsModule({ deps: () => deps, events: () => Promise.resolve(bus) }),
    productsModule,
    couponsModule,
    couponUsesModule(),
  ]);
});

beforeEach(() => {
  stripe = fakeStripe();
  deps = { gateway: stripe, box, connect: true };
  const emitted: { name: string; payload: unknown }[] = [];
  bus = {
    emitted,
    emit: (_context, event, payload) => {
      emitted.push({ name: event.name, payload });
      return Promise.resolve();
    },
    close: () => Promise.resolve(),
  };
});

afterAll(async () => {
  await db?.drop();
});

const inTenant = <T>(tenantId: string, work: (ctx: TenantContext) => Promise<T>) =>
  withTenant(db.orm, tenantId, (em) => work({ em, tenantId }));

/** A published course at a price. */
async function course(ctx: TenantContext, slug: string, amount: number, installments?: number) {
  const id = await createCourse(ctx, usage, {
    title: `Kurs ${slug}`,
    slug,
    language: 'pl',
    start: 'empty',
  });
  const moduleId = await addModule(ctx, id, { title: 'Start', release: 'immediately' });
  await addLesson(ctx, moduleId, { title: 'Powitanie', kind: 'video' });
  await publishCourse(ctx, id);
  await setCoursePrice(ctx, id, {
    sale: 'on',
    amount,
    currency: 'PLN',
    ...(installments ? { installments } : {}),
  } as never);
  return id;
}

/** An active bundle product at a price (a bundle needs two items to be active). */
async function product(ctx: TenantContext, slug: string, amount: number, items: string[]) {
  const id = await createProduct(ctx, usage, {
    kind: 'bundle',
    title: `Pakiet ${slug}`,
    slug,
    price: { amount, currency: 'PLN' },
  });
  await setBundleItems(
    ctx,
    id,
    items.map((refId) => ({ kind: 'course', refId })),
  );
  await setProductStatus(ctx, id, 'active');
  return id;
}

/** A platform taking payments, with a course (497 zł), an ebook-like bundle (29 zł) and a pack (900 zł). */
async function shop() {
  const tenantId = randomUUID();
  const ids = await inTenant(tenantId, async (ctx) => {
    const main = await course(ctx, 'pewnosc', 49_700, 3);
    const a = await course(ctx, 'a', 10_000);
    const b = await course(ctx, 'b', 10_000);
    const ebook = await product(ctx, 'ebook', 5_900, [a, b]);
    const pack = await product(ctx, 'konsultacje', 90_000, [a, b]);
    await connectStripe(ctx, deps, { email: null, returnUrl: RETURN, refreshUrl: RETURN });
    return { main, ebook, pack };
  });
  stripe.setAccount([...stripe.accounts.keys()].at(-1) ?? '');
  await inTenant(tenantId, (ctx) => refreshPaymentAccount(ctx, deps));
  return { tenantId, ...ids };
}

const coupon = (tenantId: string, fields: Record<string, unknown> = {}) =>
  inTenant(tenantId, (ctx) =>
    createCoupon(ctx, {
      code: 'WIOSNA20',
      kind: 'percent',
      value: 20,
      appliesTo: 'all',
      startsAt: new Date(NOW.getTime() - DAY_MS),
      ...fields,
    }),
  );

/** Runs the coupon-uses job of an order event, as the worker does. */
async function follow(tenantId: string, eventName: string, orderId: string): Promise<void> {
  const job = db.registry.listenersOf(eventName).find((entry) => entry.moduleId === 'coupon-uses');
  if (!job) throw new Error(`No coupon-uses job for ${eventName}`);
  expect(job.listener.delivery).toBe('job');
  await inTenant(tenantId, (ctx) => job.listener.handle({ orderId }, ctx));
}

async function deliver(tenantId: string, type: string, objectId: string): Promise<void> {
  const event = stripe.event(type, objectId);
  const received = await inTenant(tenantId, (ctx) =>
    receiveStripeEvent(ctx, bus, { stripeEventId: event.id, type }),
  );
  if (received) await inTenant(tenantId, (ctx) => handleStripeEvent(ctx, deps, bus, received));
}

const usesOf = (tenantId: string) =>
  inTenant(tenantId, ({ em }) => em.find(CouponUse, {}, { orderBy: { createdAt: 'asc' } }));

describe('a cart with a coupon (PLAN 3, ADR 0034)', () => {
  it('prices the cart with the coupon’s discount on each item, and says why a code does not work', async () => {
    const { tenantId, main, ebook } = await shop();
    await coupon(tenantId);
    const refs = [
      { kind: 'course', id: main },
      { kind: 'product', id: ebook },
    ] as const;

    const sale = await inTenant(tenantId, (ctx) =>
      cartSale(ctx, { refs: [...refs], couponCode: 'wiosna20' }),
    );
    expect(sale).toMatchObject({
      unavailable: [],
      currency: 'PLN',
      subtotal: 55_600,
      discount: 11_120,
      total: 44_480,
      coupon: { code: 'WIOSNA20', discount: 11_120 },
      couponError: null,
      // The bundle has no installments: the cart is paid at once.
      installments: null,
    });
    expect(sale.items.map(({ refId, amount, discount }) => ({ refId, amount, discount }))).toEqual([
      { refId: main, amount: 49_700, discount: 9_940 },
      { refId: ebook, amount: 5_900, discount: 1_180 },
    ]);

    const wrong = await inTenant(tenantId, (ctx) =>
      cartSale(ctx, { refs: [...refs], couponCode: 'NIEMA' }),
    );
    expect(wrong).toMatchObject({
      coupon: null,
      couponError: 'not-found',
      discount: 0,
      total: 55_600,
    });
    expect(wrong.items.every((item) => item.discount === 0)).toBe(true);
    // Without a code: nothing to say.
    expect(
      await inTenant(tenantId, (ctx) => cartSale(ctx, { refs: [{ kind: 'course', id: main }] })),
    ).toMatchObject({ coupon: null, couponError: null, total: 49_700, installments: 3 });
  });

  it('starts the order with the discounted items and the code, taking a use of the coupon', async () => {
    const { tenantId, main } = await shop();
    await coupon(tenantId, { usesMax: 1 });
    const start = (buyer = MARTA) =>
      inTenant(tenantId, (ctx) =>
        startCartCheckout(ctx, deps, bus, {
          refs: [{ kind: 'course', id: main }],
          couponCode: 'WIOSNA20',
          buyer,
          installments: 3,
          returnUrl: RETURN,
        }),
      );
    const started = await start();
    expect(started).toMatchObject({ total: 39_760, paid: false });
    expect([...stripe.checkouts.values()].at(-1)?.request).toMatchObject({
      amount: 39_760,
      items: [{ amount: 39_760 }],
      installments: { count: 3 },
    });
    expect(await inTenant(tenantId, (ctx) => getOrder(ctx, started.orderId))).toMatchObject({
      couponCode: 'WIOSNA20',
      items: [{ amount: 39_760, discount: 9_940 }],
    });
    expect(await usesOf(tenantId)).toMatchObject([
      { orderId: started.orderId, status: 'pending', discount: 9_940 },
    ]);

    // The only use is taken: the next checkout is refused, and starts no order.
    await expect(
      start({ userId: randomUUID(), email: 'jan@example.com', name: 'Jan' }),
    ).rejects.toMatchObject({ name: 'CouponError', code: 'used-up' });
    expect(await inTenant(tenantId, ({ em }) => em.count(PaymentOrder, {}))).toBe(1);
  });

  it('gives up the same person’s unpaid order with the code, so nobody blocks it for them (ADR 0048)', async () => {
    const { tenantId, main } = await shop();
    await coupon(tenantId);
    const start = () =>
      inTenant(tenantId, (ctx) =>
        startCartCheckout(ctx, deps, bus, {
          refs: [{ kind: 'course', id: main }],
          couponCode: ' wiosna20 ',
          buyer: MARTA,
          installments: 1,
          returnUrl: RETURN,
        }),
      );
    const statuses = () =>
      inTenant(tenantId, async ({ em }) =>
        (await em.find(PaymentOrder, {}, { orderBy: { number: 'asc' } })).map((row) => row.status),
      );
    const first = await start();
    const second = await start();
    expect(stripe.checkouts.get(first.checkoutSessionId)?.view.status).toBe('expired');
    expect(await statuses()).toEqual(['expired', 'pending']);

    // A checkout that fails leaves the earlier one payable: Stripe does not roll back with the database.
    const { createCheckout } = stripe;
    stripe.createCheckout = () => Promise.reject(new StripeUnreachable('down'));
    await expect(start()).rejects.toMatchObject({ code: 'stripe-unreachable' });
    stripe.createCheckout = createCheckout;
    expect(stripe.checkouts.get(second.checkoutSessionId)?.view.status).toBe('open');
    expect(await statuses()).toEqual(['expired', 'pending']);

    // On its way (paid, Stripe's event not in yet): the use stays taken, and so does the order.
    stripe.pay(second.checkoutSessionId);
    await expect(start()).rejects.toMatchObject({ name: 'CouponError', code: 'used-by-you' });
    expect(await statuses()).toEqual(['expired', 'pending']);
    const uses = await usesOf(tenantId);
    expect(uses.find((use) => use.orderId === first.orderId)?.status).toBe('returned');
    expect(uses.find((use) => use.orderId === second.orderId)?.status).toBe('pending');
  });

  it('checks the buyer’s email against the coupon’s list when the checkout starts', async () => {
    const { tenantId, main } = await shop();
    await coupon(tenantId, { emails: ['jan@example.com'] });
    await expect(
      inTenant(tenantId, (ctx) =>
        startCartCheckout(ctx, deps, bus, {
          refs: [{ kind: 'course', id: main }],
          couponCode: 'WIOSNA20',
          buyer: MARTA,
          installments: 1,
          returnUrl: RETURN,
        }),
      ),
    ).rejects.toMatchObject({ code: 'not-for-you' });
  });

  it('refuses a cart whose items changed since it was shown', async () => {
    const { tenantId, main } = await shop();
    await expect(
      inTenant(tenantId, (ctx) =>
        startCartCheckout(ctx, deps, bus, {
          refs: [
            { kind: 'course', id: main },
            { kind: 'course', id: randomUUID() },
          ],
          buyer: MARTA,
          installments: 1,
          returnUrl: RETURN,
        }),
      ),
    ).rejects.toBeInstanceOf(CartChangedError);
  });

  it('pays a cart discounted to nothing without Stripe; the use counts once the order is paid', async () => {
    const { tenantId, main } = await shop();
    await coupon(tenantId, { value: 100 });
    const started = await inTenant(tenantId, (ctx) =>
      startCartCheckout(ctx, deps, bus, {
        refs: [{ kind: 'course', id: main }],
        couponCode: 'WIOSNA20',
        buyer: MARTA,
        installments: 3,
        returnUrl: RETURN,
      }),
    );
    expect(started).toMatchObject({ paid: true, total: 0 });
    expect(stripe.checkouts.size).toBe(0);
    expect(bus.emitted).toContainEqual({
      name: orderPaid.name,
      payload: { orderId: started.orderId },
    });
    await follow(tenantId, orderPaid.name, started.orderId);
    expect(await usesOf(tenantId)).toMatchObject([{ orderId: started.orderId, status: 'paid' }]);
  });

  it('marks the use paid with its order, and gives it back on a whole refund only', async () => {
    const { tenantId, main } = await shop();
    await coupon(tenantId);
    const started = await inTenant(tenantId, (ctx) =>
      startCartCheckout(ctx, deps, bus, {
        refs: [{ kind: 'course', id: main }],
        couponCode: 'WIOSNA20',
        buyer: MARTA,
        installments: 1,
        returnUrl: RETURN,
      }),
    );
    const paid = stripe.pay(started.checkoutSessionId);
    await deliver(tenantId, 'checkout.session.completed', started.checkoutSessionId);
    await follow(tenantId, orderPaid.name, started.orderId);
    await follow(tenantId, orderPaid.name, started.orderId);
    expect(await usesOf(tenantId)).toMatchObject([{ status: 'paid' }]);

    const part = stripe.refundCharge(paid.paymentIntentId ?? '', 10_000);
    await deliver(tenantId, 'charge.refunded', part.id);
    await follow(tenantId, orderRefunded.name, started.orderId);
    expect(await usesOf(tenantId)).toMatchObject([{ status: 'paid' }]);

    const whole = stripe.refundCharge(paid.paymentIntentId ?? '');
    await deliver(tenantId, 'charge.refunded', whole.id);
    await follow(tenantId, orderRefunded.name, started.orderId);
    expect(await usesOf(tenantId)).toMatchObject([{ status: 'returned' }]);
    // An order the platform no longer has: nothing to follow.
    await follow(tenantId, orderRefunded.name, randomUUID());
  });
});

describe('offers "Dodaj do koszyka teraz" (D5, ADR 0034)', () => {
  it('offers at most two cheaper items with the cart’s items, priced by the server when taken', async () => {
    const { tenantId, main, ebook, pack } = await shop();
    await inTenant(tenantId, (ctx) =>
      saveOffers(ctx, { kind: 'course', id: main }, [
        { kind: 'product', id: ebook, amount: 2_900, description: 'Codzienne ćwiczenia (PDF)' },
        { kind: 'product', id: pack, amount: 63_000 },
      ]),
    );
    const refs = [{ kind: 'course', id: main }] as const;

    const shown = await inTenant(tenantId, (ctx) => cartSale(ctx, { refs: [...refs] }));
    expect(shown.offers).toEqual([
      {
        main: { kind: 'course', id: main },
        kind: 'product',
        id: ebook,
        title: 'Pakiet ebook',
        price: 5_900,
        amount: 2_900,
        currency: 'PLN',
        description: 'Codzienne ćwiczenia (PDF)',
        taken: false,
      },
      expect.objectContaining({ id: pack, price: 90_000, amount: 63_000, taken: false }),
    ]);
    expect(shown.total).toBe(49_700);

    const taken = await inTenant(tenantId, (ctx) =>
      cartSale(ctx, {
        refs: [...refs],
        offers: [{ kind: 'product', id: ebook }],
        couponCode: 'NONE',
      }),
    );
    expect(taken.items.map(({ refId, amount }) => ({ refId, amount }))).toEqual([
      { refId: main, amount: 49_700 },
      { refId: ebook, amount: 2_900 },
    ]);
    expect(taken.offers.map(({ id, taken: isTaken }) => [id, isTaken])).toEqual([
      [ebook, true],
      [pack, false],
    ]);
    expect(taken).toMatchObject({ subtotal: 52_600, total: 52_600 });

    // The coupon applies to the offers too.
    await coupon(tenantId);
    const discounted = await inTenant(tenantId, (ctx) =>
      cartSale(ctx, {
        refs: [...refs],
        offers: [{ kind: 'product', id: ebook }],
        couponCode: 'WIOSNA20',
      }),
    );
    expect(discounted.items.map(({ discount }) => discount)).toEqual([9_940, 580]);

    // Taken through the checkout: the order holds it at the offer's price.
    const started = await inTenant(tenantId, (ctx) =>
      startCartCheckout(ctx, deps, bus, {
        refs: [...refs],
        offers: [{ kind: 'product', id: pack }],
        buyer: MARTA,
        installments: 1,
        returnUrl: RETURN,
      }),
    );
    expect(await inTenant(tenantId, (ctx) => getOrder(ctx, started.orderId))).toMatchObject({
      total: 112_700,
      items: [
        { refId: main, amount: 49_700 },
        { refId: pack, amount: 63_000 },
      ],
    });
  });

  it('takes an offer only with its main item in the cart; it replaces the same item bought at full price', async () => {
    const { tenantId, main, ebook } = await shop();
    await inTenant(tenantId, (ctx) =>
      saveOffers(ctx, { kind: 'course', id: main }, [
        { kind: 'product', id: ebook, amount: 2_900 },
      ]),
    );
    const alone = await inTenant(tenantId, (ctx) =>
      cartSale(ctx, {
        refs: [{ kind: 'product', id: ebook }],
        offers: [{ kind: 'product', id: ebook }],
      }),
    );
    expect(alone).toMatchObject({ offers: [], unavailable: [{ kind: 'product', id: ebook }] });
    await expect(
      inTenant(tenantId, (ctx) =>
        startCartCheckout(ctx, deps, bus, {
          refs: [{ kind: 'product', id: ebook }],
          offers: [{ kind: 'product', id: ebook }],
          buyer: MARTA,
          installments: 1,
          returnUrl: RETURN,
        }),
      ),
    ).rejects.toBeInstanceOf(CartChangedError);

    const both = await inTenant(tenantId, (ctx) =>
      cartSale(ctx, {
        refs: [
          { kind: 'course', id: main },
          { kind: 'product', id: ebook },
        ],
        offers: [{ kind: 'product', id: ebook }],
      }),
    );
    expect(both.items.map(({ refId, amount }) => ({ refId, amount }))).toEqual([
      { refId: main, amount: 49_700 },
      { refId: ebook, amount: 2_900 },
    ]);
  });

  it('takes only one of two items that offer each other, so one is always bought at its full price', async () => {
    const { tenantId, main, ebook, pack } = await shop();
    const course = { kind: 'course' as const, id: main };
    const product = { kind: 'product' as const, id: ebook };
    await inTenant(tenantId, async (ctx) => {
      await saveOffers(ctx, course, [{ ...product, amount: 100 }]);
      await saveOffers(ctx, product, [{ ...course, amount: 100 }]);
    });
    const sale = (offers: (typeof course | typeof product)[]) =>
      inTenant(tenantId, (ctx) => cartSale(ctx, { refs: [course, product], offers }));

    // Both are offered until one is taken.
    expect((await sale([])).offers).toHaveLength(2);
    expect((await sale([product])).offers.map(({ id }) => id)).toEqual([ebook]);
    expect((await sale([course])).offers.map(({ id }) => id)).toEqual([main]);
    // Both asked for (a forged request): the second is lost.
    const both = await sale([course, product]);
    expect(both.items.filter(({ amount }) => amount === 100)).toHaveLength(1);
    expect(both.unavailable).toHaveLength(1);

    // A third item, bought at its full price, offers one of them too: then both offers stand.
    const third = { kind: 'product' as const, id: pack };
    await inTenant(tenantId, (ctx) => saveOffers(ctx, third, [{ ...course, amount: 100 }]));
    const all = await inTenant(tenantId, (ctx) =>
      cartSale(ctx, {
        refs: [product, course, third],
        offers: [course, product],
      }),
    );
    expect(all.unavailable).toEqual([]);
    expect(all.items.filter(({ amount }) => amount === 100)).toHaveLength(2);
  });

  it('offers nothing with an item that costs nothing in the cart', async () => {
    const { tenantId, main, ebook } = await shop();
    const free = await inTenant(tenantId, async (ctx) => {
      const id = await createProduct(ctx, usage, {
        kind: 'bundle',
        title: 'Darmowy pakiet',
        slug: 'darmowy',
        price: { amount: 0, currency: 'PLN' },
      });
      const a = await course(ctx, 'c', 10_000);
      await setBundleItems(ctx, id, [
        { kind: 'course', refId: a },
        { kind: 'course', refId: main },
      ]);
      await setProductStatus(ctx, id, 'active');
      await saveOffers(ctx, { kind: 'product', id }, [{ kind: 'product', id: ebook, amount: 100 }]);
      return id;
    });
    const sale = await inTenant(tenantId, (ctx) =>
      cartSale(ctx, {
        refs: [
          { kind: 'course', id: main },
          { kind: 'product', id: free },
        ],
      }),
    );
    expect(sale.offers).toEqual([]);
  });

  it('saves offers of items for sale, cheaper than their price, and shows them in the editor', async () => {
    const { tenantId, main, ebook, pack } = await shop();
    const save = (offers: Parameters<typeof saveOffers>[2]) =>
      inTenant(tenantId, (ctx) => saveOffers(ctx, { kind: 'course', id: main }, offers));
    await expect(save([{ kind: 'product', id: ebook, amount: 5_900 }])).rejects.toMatchObject({
      code: 'invalid-offer',
    });
    await expect(save([{ kind: 'product', id: randomUUID(), amount: 100 }])).rejects.toMatchObject({
      code: 'invalid-offer',
    });
    await expect(
      inTenant(tenantId, (ctx) =>
        saveOffers(ctx, { kind: 'course', id: randomUUID() }, [
          { kind: 'product', id: ebook, amount: 100 },
        ]),
      ),
    ).rejects.toMatchObject({ code: 'invalid-offer' });

    await save([{ kind: 'product', id: pack, amount: 63_000 }]);
    await inTenant(tenantId, (ctx) => setProductStatus(ctx, pack, 'retired'));
    expect(
      await inTenant(tenantId, (ctx) => offerEditor(ctx, { kind: 'course', id: main })),
    ).toEqual([
      {
        kind: 'product',
        id: pack,
        title: 'Pakiet konsultacje',
        price: null,
        amount: 63_000,
        currency: 'PLN',
        description: null,
        forSale: false,
      },
    ]);
    // An offer no longer for sale is not offered.
    expect(
      (await inTenant(tenantId, (ctx) => cartSale(ctx, { refs: [{ kind: 'course', id: main }] })))
        .offers,
    ).toEqual([]);
  });
});

describe('coupons for chosen items (D2, ADR 0034)', () => {
  it('creates a coupon only for courses and products the platform has', async () => {
    const { tenantId, main, ebook } = await shop();
    const create = (items: { kind: 'course' | 'product'; refId: string }[], code = 'WYBRANE') =>
      inTenant(tenantId, (ctx) =>
        createCouponForPlatform(ctx, {
          code,
          kind: 'percent',
          value: 10,
          appliesTo: 'items',
          items,
          startsAt: new Date(NOW.getTime() - DAY_MS),
        }),
      );
    await expect(
      create([
        { kind: 'course', refId: main },
        { kind: 'product', refId: randomUUID() },
      ]),
    ).rejects.toMatchObject({ name: 'CouponError', code: 'unknown-item' });
    // A product's id named as a course is not a course.
    await expect(create([{ kind: 'course', refId: ebook }])).rejects.toMatchObject({
      code: 'unknown-item',
    });
    // Another platform's course is unknown here.
    const other = await shop();
    await expect(create([{ kind: 'course', refId: other.main }])).rejects.toMatchObject({
      code: 'unknown-item',
    });
    await expect(
      create([
        { kind: 'course', refId: main },
        { kind: 'product', refId: ebook },
      ]),
    ).resolves.toMatchObject({ code: 'WYBRANE', appliesTo: 'items' });
    // Without chosen items nothing is looked up.
    await expect(
      inTenant(tenantId, (ctx) =>
        createCouponForPlatform(ctx, {
          code: 'WSZYSTKO',
          kind: 'percent',
          value: 10,
          appliesTo: 'all',
          startsAt: NOW,
        }),
      ),
    ).resolves.toMatchObject({ appliesTo: 'all', items: [] });
  });
});

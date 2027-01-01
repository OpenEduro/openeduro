import { randomBytes, randomUUID } from 'node:crypto';
import {
  addLesson,
  addModule,
  coursesModule,
  createCourse,
  publishCourse,
  setCoursePrice,
} from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import { filesModule } from '@openeduro/files';
import { testStorage } from '@openeduro/files/testing';
import { organizationModule } from '@openeduro/organization';
import {
  connectStripe,
  handleStripeEvent,
  paymentsModule,
  receiveStripeEvent,
  refreshPaymentAccount,
  startCheckout,
  type PaymentDeps,
  type SaleItem,
} from '@openeduro/payments';
import { fakeStripe, type FakeStripe } from '@openeduro/payments/testing';
import {
  createRegistry,
  createSecretBox,
  usageGate,
  type EventBus,
  type TenantContext,
} from '@openeduro/platform';
import {
  archiveProduct,
  createProduct,
  productsModule,
  restoreProduct,
  setProductStatus,
} from '@openeduro/products';
import { videoModule, type VideoDeps } from '@openeduro/video';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  catalogItems,
  catalogList,
  catalogRows,
  type CatalogListOptions,
} from '../src/catalog-list';
import { createPlatformTestDatabase, type PlatformTestDatabase } from './harness';

// PLAN 3 products (D4): one creator panel "Produkty" lists courses and products together.
let db: PlatformTestDatabase;
let stripe: FakeStripe;
let deps: PaymentDeps;
const box = createSecretBox(randomBytes(32));
const usage = usageGate(createRegistry([]));
const RETURN = 'https://anna.test/checkout/done';
const bus: EventBus = {
  emit: () => Promise.resolve(),
  close: () => Promise.resolve(),
};

const anna = randomUUID();
const ids: Record<string, string> = {};

const inTenant = <T>(tenantId: string, work: (ctx: TenantContext) => Promise<T>) =>
  withTenant(db.orm, tenantId, (em) => work({ em, tenantId }));

/** Creation times are compared: each item is made a moment after the one before. */
const moment = () => new Promise((resolve) => setTimeout(resolve, 5));

async function course(
  tenantId: string,
  title: string,
  slug: string,
  options: { publish?: boolean; amount?: number } = {},
): Promise<string> {
  await moment();
  return inTenant(tenantId, async (ctx) => {
    const id = await createCourse(ctx, usage, { title, slug, language: 'pl', start: 'empty' });
    const moduleId = await addModule(ctx, id, { title: 'Start', release: 'immediately' });
    await addLesson(ctx, moduleId, { title: 'Powitanie', kind: 'video' });
    if (options.publish) await publishCourse(ctx, id);
    if (options.amount) {
      await setCoursePrice(ctx, id, { sale: 'on', amount: options.amount, currency: 'PLN' });
    }
    return id;
  });
}

async function product(
  tenantId: string,
  input: Parameters<typeof createProduct>[2],
): Promise<string> {
  await moment();
  return inTenant(tenantId, (ctx) => createProduct(ctx, usage, input));
}

const PLN = (amount: number) => ({ amount, currency: 'PLN' as const });

/** One order of these items, paid and confirmed by Stripe's event. */
async function paidOrder(tenantId: string, items: SaleItem[]): Promise<void> {
  const started = await inTenant(tenantId, (ctx) =>
    startCheckout(ctx, deps, {
      items,
      buyer: { userId: randomUUID(), email: 'marta@example.com', name: 'Marta Nowak' },
      installments: 1,
      returnUrl: RETURN,
    }),
  );
  stripe.pay(started.checkoutSessionId);
  const event = stripe.event('checkout.session.completed', started.checkoutSessionId);
  const received = await inTenant(tenantId, (ctx) =>
    receiveStripeEvent(ctx, bus, { stripeEventId: event.id, type: event.type }),
  );
  if (received) await inTenant(tenantId, (ctx) => handleStripeEvent(ctx, deps, bus, received));
}

const item = (kind: 'course' | 'product', refId: string, amount: number): SaleItem => ({
  kind,
  refId,
  title: 'Pozycja',
  amount,
  currency: 'PLN',
  installments: null,
});

beforeAll(async () => {
  stripe = fakeStripe();
  deps = { gateway: stripe, box, connect: true };
  db = await createPlatformTestDatabase([
    filesModule({ storage: testStorage }),
    // Courses depend on video; nothing here plays one.
    videoModule({ deps: () => ({}) as VideoDeps }),
    organizationModule,
    coursesModule,
    productsModule,
    paymentsModule({ deps: () => deps, events: () => Promise.resolve(bus) }),
  ]);

  // Anna's platform, made in this order: two courses, then three products.
  ids.assertywnosc = await course(anna, 'Asertywność', 'asertywnosc');
  ids.lagodny = await course(anna, 'Łagodny start', 'lagodny', { publish: true, amount: 49_700 });
  ids.cwiczenia = await product(anna, {
    kind: 'file',
    title: 'Ćwiczenia',
    slug: 'cwiczenia',
    price: PLN(1_900),
  });
  ids.pakiet = await product(anna, {
    kind: 'bundle',
    title: 'Pakiet Lider',
    slug: 'pakiet-lider',
    price: PLN(129_000),
  });
  ids.zeszyt = await product(anna, {
    kind: 'file',
    title: 'Zeszyt',
    slug: 'zeszyt',
    price: PLN(0),
    leadMagnet: true,
  });
  await inTenant(anna, (ctx) => setProductStatus(ctx, ids.zeszyt ?? '', 'retired'));

  // Sales: the course once, the exercises twice.
  await inTenant(anna, (ctx) =>
    connectStripe(ctx, deps, { email: null, returnUrl: RETURN, refreshUrl: RETURN }),
  );
  const [account = ''] = [...stripe.accounts.keys()];
  stripe.setAccount(account);
  await inTenant(anna, (ctx) => refreshPaymentAccount(ctx, deps));
  await paidOrder(anna, [
    item('course', ids.lagodny ?? '', 49_700),
    item('product', ids.cwiczenia ?? '', 1_900),
  ]);
  await paidOrder(anna, [item('product', ids.cwiczenia ?? '', 1_900)]);
});

afterAll(async () => {
  await db?.drop();
});

const list = (options: Partial<CatalogListOptions> = {}, tenantId = anna) =>
  inTenant(tenantId, (ctx) =>
    catalogList(ctx, {
      type: 'all',
      sort: 'name',
      dir: 'asc',
      page: 1,
      pageSize: 10,
      ...options,
    }),
  );

const titles = async (options: Partial<CatalogListOptions>) =>
  (await list(options)).rows.map((row) => row.title);

describe('the panel list of courses and products (PLAN 3, D4)', () => {
  it('lists courses and products together, with their prices, sales, statuses and links', async () => {
    const all = await list();

    expect(all.total).toBe(5);
    expect(all.page).toBe(1);
    expect(all.counts).toEqual({ all: 5, courses: 2, files: 2, bundles: 1, meetings: 0 });
    expect(all.rows.map((row) => row.title)).toEqual([
      'Asertywność',
      'Ćwiczenia',
      'Łagodny start',
      'Pakiet Lider',
      'Zeszyt',
    ]);
    expect(all.rows.find((row) => row.title === 'Łagodny start')).toEqual({
      kind: 'course',
      id: ids.lagodny,
      title: 'Łagodny start',
      slug: 'lagodny',
      status: 'published',
      visibility: 'public',
      lessonCount: 1,
      price: { amount: 49_700, currency: 'PLN' },
      sales: 1,
      coverFileId: null,
      archived: false,
      forSale: true,
      createdAt: expect.any(Date),
      href: `/admin/courses/${ids.lagodny}`,
    });
    expect(all.rows.find((row) => row.title === 'Zeszyt')).toEqual({
      kind: 'product',
      productKind: 'file',
      id: ids.zeszyt,
      title: 'Zeszyt',
      slug: 'zeszyt',
      status: 'retired',
      leadMagnet: true,
      price: { amount: 0, currency: 'PLN' },
      sales: 0,
      coverFileId: null,
      archived: false,
      forSale: false,
      createdAt: expect.any(Date),
      href: `/admin/products/${ids.zeszyt}`,
    });
    expect(all.rows.find((row) => row.title === 'Asertywność')).toMatchObject({
      status: 'draft',
      price: null,
      sales: 0,
    });
    expect(all.rows.find((row) => row.title === 'Ćwiczenia')).toMatchObject({ sales: 2 });
  });

  it('filters by type: courses, files or bundles', async () => {
    const courses = await list({ type: 'courses' });
    expect(courses.rows.map((row) => row.title)).toEqual(['Asertywność', 'Łagodny start']);
    expect(courses.total).toBe(2);
    // The counts of every type stay, for the filter tabs.
    expect(courses.counts).toEqual({ all: 5, courses: 2, files: 2, bundles: 1, meetings: 0 });
    expect(await titles({ type: 'files' })).toEqual(['Ćwiczenia', 'Zeszyt']);
    expect(await titles({ type: 'bundles' })).toEqual(['Pakiet Lider']);
  });

  it('sorts by name, type, price, sales, status and date, both ways', async () => {
    expect(await titles({ sort: 'name', dir: 'desc' })).toEqual([
      'Zeszyt',
      'Pakiet Lider',
      'Łagodny start',
      'Ćwiczenia',
      'Asertywność',
    ]);
    // Courses, then files, then bundles; the same type by name.
    expect(await titles({ sort: 'type' })).toEqual([
      'Asertywność',
      'Łagodny start',
      'Ćwiczenia',
      'Zeszyt',
      'Pakiet Lider',
    ]);
    expect(await titles({ sort: 'type', dir: 'desc' })).toEqual([
      'Pakiet Lider',
      'Ćwiczenia',
      'Zeszyt',
      'Asertywność',
      'Łagodny start',
    ]);
    // What has no price comes last either way.
    expect(await titles({ sort: 'price' })).toEqual([
      'Zeszyt',
      'Ćwiczenia',
      'Łagodny start',
      'Pakiet Lider',
      'Asertywność',
    ]);
    expect(await titles({ sort: 'price', dir: 'desc' })).toEqual([
      'Pakiet Lider',
      'Łagodny start',
      'Ćwiczenia',
      'Zeszyt',
      'Asertywność',
    ]);
    expect(await titles({ sort: 'sales', dir: 'desc' })).toEqual([
      'Ćwiczenia',
      'Łagodny start',
      'Asertywność',
      'Pakiet Lider',
      'Zeszyt',
    ]);
    expect(await titles({ sort: 'sales' })).toEqual([
      'Asertywność',
      'Pakiet Lider',
      'Zeszyt',
      'Łagodny start',
      'Ćwiczenia',
    ]);
    // Drafts, then what is published or active, then what is retired.
    expect(await titles({ sort: 'status' })).toEqual([
      'Asertywność',
      'Ćwiczenia',
      'Pakiet Lider',
      'Łagodny start',
      'Zeszyt',
    ]);
    expect(await titles({ sort: 'status', dir: 'desc' })).toEqual([
      'Zeszyt',
      'Łagodny start',
      'Asertywność',
      'Ćwiczenia',
      'Pakiet Lider',
    ]);
    expect(await titles({ sort: 'created' })).toEqual([
      'Asertywność',
      'Łagodny start',
      'Ćwiczenia',
      'Pakiet Lider',
      'Zeszyt',
    ]);
    expect(await titles({ sort: 'created', dir: 'desc' })).toEqual([
      'Zeszyt',
      'Pakiet Lider',
      'Ćwiczenia',
      'Łagodny start',
      'Asertywność',
    ]);
  });

  it('searches titles without case or Polish letters, in every type', async () => {
    const found = await list({ query: 'LAG' });
    expect(found.rows.map((row) => row.title)).toEqual(['Łagodny start']);
    expect(found.total).toBe(1);

    const both = await list({ query: 'c' });
    expect(both.rows.map((row) => row.title)).toEqual(['Asertywność', 'Ćwiczenia']);
    expect(both.counts).toEqual({ all: 2, courses: 1, files: 1, bundles: 0, meetings: 0 });
    expect(await titles({ query: 'c', type: 'files' })).toEqual(['Ćwiczenia']);
    expect((await list({ query: 'brak' })).total).toBe(0);
    // The query is plain text, never a pattern.
    expect((await list({ query: '%' })).total).toBe(0);
  });

  it('pages the list, and shows the last page for a page past the end', async () => {
    expect(await titles({ pageSize: 2 })).toEqual(['Asertywność', 'Ćwiczenia']);
    expect(await titles({ pageSize: 2, page: 2 })).toEqual(['Łagodny start', 'Pakiet Lider']);
    const last = await list({ pageSize: 2, page: 9 });
    expect(last.rows.map((row) => row.title)).toEqual(['Zeszyt']);
    expect(last).toMatchObject({ page: 3, total: 5 });
    // Sales are counted for the page shown too.
    expect((await list({ pageSize: 2, page: 1 })).rows[1]).toMatchObject({ sales: 2 });

    const empty = await list({ type: 'bundles', query: 'brak', page: 4 });
    expect(empty).toMatchObject({ rows: [], total: 0, page: 1 });
  });

  it('refuses a page or page size that is not a sensible whole number', async () => {
    await expect(list({ page: 0 })).rejects.toThrow(RangeError);
    await expect(list({ page: 1.5 })).rejects.toThrow(RangeError);
    await expect(list({ pageSize: 0 })).rejects.toThrow(RangeError);
    await expect(list({ pageSize: 1_000 })).rejects.toThrow(RangeError);
    await expect(list({ type: 'everything' as never })).rejects.toThrow(RangeError);
    await expect(list({ sort: 'size' as never })).rejects.toThrow(RangeError);
    await expect(list({ dir: 'up' as never })).rejects.toThrow(RangeError);
  });

  it('shows nothing of another platform', async () => {
    const other = randomUUID();
    await course(other, 'Kurs innej platformy', 'inny');

    expect(await list({}, randomUUID())).toEqual({
      rows: [],
      total: 0,
      page: 1,
      counts: { all: 0, courses: 0, files: 0, bundles: 0, meetings: 0 },
    });
    expect((await list({}, other)).rows.map((row) => row.title)).toEqual(['Kurs innej platformy']);
    expect(await titles({ query: 'innej' })).toEqual([]);
  });

  it('filters by status, mapped for courses and products (ADR 0035)', async () => {
    expect(await titles({ status: 'draft' })).toEqual(['Asertywność', 'Ćwiczenia', 'Pakiet Lider']);
    expect(await titles({ status: 'live' })).toEqual(['Łagodny start']);
    expect(await titles({ status: 'retired' })).toEqual(['Zeszyt']);
    expect(await titles({ status: 'hidden' })).toEqual([]);
    // The type counts follow the other filters, for the tabs.
    expect((await list({ status: 'draft' })).counts).toEqual({
      all: 3,
      courses: 1,
      files: 1,
      bundles: 1,
      meetings: 0,
    });
    await expect(list({ status: 'gone' as never })).rejects.toThrow(RangeError);
  });

  it('filters by price and by what sells now (ADR 0035)', async () => {
    expect(await titles({ price: 'free' })).toEqual(['Zeszyt']);
    expect(await titles({ price: 'paid' })).toEqual(['Ćwiczenia', 'Łagodny start', 'Pakiet Lider']);
    expect(await titles({ price: 'leadMagnet' })).toEqual(['Zeszyt']);
    expect(await titles({ onSale: true })).toEqual(['Łagodny start']);
    await expect(list({ price: 'cheap' as never })).rejects.toThrow(RangeError);
  });

  it('keeps archived items out of the list, and shows only them under "Zarchiwizowane"', async () => {
    await inTenant(anna, (ctx) => archiveProduct(ctx, ids.pakiet ?? ''));
    try {
      expect(await titles({})).not.toContain('Pakiet Lider');
      expect((await list({})).counts.bundles).toBe(0);
      const archived = await list({ archived: true });
      expect(archived.rows.map((row) => row.title)).toEqual(['Pakiet Lider']);
      expect(archived.rows[0]).toMatchObject({ archived: true, forSale: false });
    } finally {
      await inTenant(anna, (ctx) => restoreProduct(ctx, ids.pakiet ?? ''));
    }
  });

  it('names what a page may sell or give: free only for a product priced at 0 (ADR 0044)', async () => {
    const items = await inTenant(anna, (ctx) => catalogItems(ctx));
    const { rows } = await inTenant(anna, (ctx) =>
      catalogList(ctx, {
        type: 'all',
        price: 'free',
        sort: 'name',
        dir: 'asc',
        page: 1,
        pageSize: 100,
      }),
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(items.filter((item) => item.free).map((item) => item.id)).toEqual(
      rows.filter((row) => row.kind === 'product').map((row) => row.id),
    );
  });

  it('gives every row of a filter at once, sorted, for the CSV and "select all" (ADR 0035)', async () => {
    const rows = await inTenant(anna, (ctx) =>
      catalogRows(ctx, { type: 'all', status: 'draft', sort: 'name', dir: 'desc' }),
    );
    expect(rows.map((row) => [row.title, row.sales])).toEqual([
      ['Pakiet Lider', 0],
      ['Ćwiczenia', 2],
      ['Asertywność', 0],
    ]);
  });
});

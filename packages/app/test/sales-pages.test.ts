import { randomUUID } from 'node:crypto';
import { bookingModule, createMeetingType, setMeetingTypeActive } from '@openeduro/booking';
import {
  addLesson,
  addModule,
  archiveCourse,
  deleteCourse,
  createCourse,
  coursesModule,
  publishCourse,
  setCoursePrice,
  updateCourseSettings,
} from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import { filesModule } from '@openeduro/files';
import { testStorage } from '@openeduro/files/testing';
import { organizationModule } from '@openeduro/organization';
import { getPage, pagesModule, publishPage, unpublishPage } from '@openeduro/pages';
import { createRegistry, usageGate, type TenantContext } from '@openeduro/platform';
import {
  createProduct,
  productsModule,
  setBundleItems,
  setProductMeetings,
  setProductStatus,
} from '@openeduro/products';
import { videoModule, type VideoDeps } from '@openeduro/video';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createPlatformPage,
  pageOffer,
  salesPagePath,
  sitemapPages,
  updatePlatformPage,
} from '../src/sales-pages';
import { storefront, storefrontPaths } from '../src/storefront';
import { createPlatformTestDatabase, type PlatformTestDatabase } from './harness';

// ADR 0043: a page of the builder that sells a course or a product, with the item's data as it is now.

let db: PlatformTestDatabase;
const usage = usageGate(createRegistry([]));

beforeAll(async () => {
  db = await createPlatformTestDatabase([
    filesModule({ storage: testStorage }),
    videoModule({ deps: () => ({}) as VideoDeps }),
    organizationModule,
    coursesModule,
    productsModule,
    bookingModule,
    pagesModule,
  ]);
});
afterAll(async () => {
  await db?.drop();
});

const inTenant = <T>(tenantId: string, work: (ctx: TenantContext) => Promise<T>) =>
  withTenant(db.orm, tenantId, (em) => work({ em, tenantId }));

const priced = (amount: number) =>
  ({ sale: 'on', amount, currency: 'PLN', compareAt: null, installments: null }) as const;

const MEETING = {
  name: 'Konsultacja',
  minutes: 60,
  price: { amount: 35_000, currency: 'PLN' },
  bufferMinutes: 0,
  noticeHours: 24,
  cancelHours: 24,
  place: 'online',
  placeDetails: 'https://meet.example.com/anna',
  question: '',
} as const;

async function newCourse(
  ctx: TenantContext,
  slug: string,
  { visibility = 'public' as 'public' | 'hidden' | 'private', publish = true } = {},
) {
  const id = await createCourse(ctx, usage, {
    title: `Kurs ${slug}`,
    slug,
    language: 'pl',
    start: 'empty',
  });
  const moduleId = await addModule(ctx, id, { title: 'Start', release: 'immediately' });
  await addLesson(ctx, moduleId, { title: 'Witaj', kind: 'video' });
  await updateCourseSettings(ctx, id, {
    slug,
    visibility,
    access: 'lifetime',
    prerequisiteCourseId: null,
    capacity: null,
  });
  await setCoursePrice(ctx, id, priced(49_700));
  if (publish) await publishCourse(ctx, id);
  return { kind: 'course' as const, id };
}

const newPage = (path: string, item: { kind: 'course' | 'product'; id: string } | null) =>
  ({ name: 'Strona', path, template: 'sales', language: 'pl', item }) as const;

async function publishedPage(
  ctx: TenantContext,
  path: string,
  item: { kind: 'course' | 'product'; id: string },
) {
  const id = await createPlatformPage(ctx, usage, newPage(path, item));
  await publishPage(ctx, id);
  return id;
}

describe('what a sales page sells', () => {
  it('starts with the item’s title, and only sells what the platform has', async () => {
    const tenant = randomUUID();
    const other = randomUUID();
    const foreign = await inTenant(other, (ctx) => newCourse(ctx, 'obcy'));
    await inTenant(tenant, async (ctx) => {
      const item = await newCourse(ctx, 'nawyki');
      const id = await createPlatformPage(ctx, usage, newPage('/nawyki', item));
      expect(JSON.stringify((await getPage(ctx, id))?.draft)).toContain('"Kurs nawyki"');
      for (const wrong of [foreign, { kind: 'product' as const, id: item.id }]) {
        await expect(createPlatformPage(ctx, usage, newPage('/inna', wrong))).rejects.toMatchObject(
          { code: 'invalid-item' },
        );
        await expect(
          updatePlatformPage(ctx, id, { name: 'Strona', path: '/nawyki', item: wrong }),
        ).rejects.toMatchObject({ code: 'invalid-item' });
      }
      await updatePlatformPage(ctx, id, { name: 'Strona', path: '/nawyki', item: null });
      expect((await getPage(ctx, id))?.item).toBeNull();
    });
  });

  it('saves the other settings of a page whose course was deleted', async () => {
    await inTenant(randomUUID(), async (ctx) => {
      const item = await newCourse(ctx, 'nawyki');
      const id = await createPlatformPage(ctx, usage, newPage('/nawyki', item));
      const events = { emit: () => Promise.resolve(), close: () => Promise.resolve() };
      await deleteCourse(ctx, events, item.id);
      await updatePlatformPage(ctx, id, { name: 'Nowa nazwa', path: '/nawyki', item });
      expect((await getPage(ctx, id))?.name).toBe('Nowa nazwa');
    });
  });

  it('gives a course with today’s price and program, and no price once it is not sold', async () => {
    await inTenant(randomUUID(), async (ctx) => {
      const item = await newCourse(ctx, 'nawyki');
      expect(await pageOffer(ctx, item)).toMatchObject({
        kind: 'course',
        title: 'Kurs nawyki',
        price: { amount: 49_700 },
        hidden: false,
        open: true,
        modules: [{ title: 'Start', lessons: [{ title: 'Witaj' }] }],
      });
      await setCoursePrice(ctx, item.id, priced(9900));
      expect((await pageOffer(ctx, item))?.price?.amount).toBe(9900);
      await archiveCourse(ctx, item.id);
      expect(await pageOffer(ctx, item)).toMatchObject({ title: 'Kurs nawyki', price: null });
    });
  });

  it('keeps the program of a draft or private course to the creator', async () => {
    await inTenant(randomUUID(), async (ctx) => {
      const draft = await newCourse(ctx, 'szkic', { publish: false });
      const secret = await newCourse(ctx, 'prywatny', { visibility: 'private' });
      const hidden = await newCourse(ctx, 'ukryty', { visibility: 'hidden' });
      expect(await pageOffer(ctx, draft)).toMatchObject({
        price: null,
        open: false,
        hidden: true,
      });
      expect(await pageOffer(ctx, secret)).toMatchObject({
        price: null,
        open: false,
        hidden: true,
      });
      expect(await pageOffer(ctx, hidden)).toMatchObject({
        price: { amount: 49_700 },
        open: true,
        hidden: true,
      });
    });
  });

  it('gives a bundle with its contents, and nothing for an item of another platform', async () => {
    const tenant = randomUUID();
    const bundle = await inTenant(tenant, async (ctx) => {
      const first = await newCourse(ctx, 'a');
      const second = await newCourse(ctx, 'b');
      const id = await createProduct(ctx, usage, {
        kind: 'bundle',
        title: 'Pakiet',
        slug: 'pakiet',
        price: { amount: 79_700, currency: 'PLN', installments: null },
      });
      await setBundleItems(
        ctx,
        id,
        [first, second].map((course) => ({ kind: 'course' as const, refId: course.id })),
      );
      const item = { kind: 'product' as const, id };
      expect(await pageOffer(ctx, item)).toMatchObject({ price: null, open: false });
      await setProductStatus(ctx, id, 'active');
      expect(await pageOffer(ctx, item)).toMatchObject({
        kind: 'bundle',
        price: { amount: 79_700 },
        contents: [{ title: 'Kurs a' }, { title: 'Kurs b' }],
      });
      return item;
    });
    expect(await inTenant(randomUUID(), (ctx) => pageOffer(ctx, bundle))).toBeNull();
  });
});

describe('the way to a sales page', () => {
  it('leads from the catalogue and the item’s address while the page is published', async () => {
    await inTenant(randomUUID(), async (ctx) => {
      const item = await newCourse(ctx, 'nawyki');
      const id = await publishedPage(ctx, '/zmien-nawyki', item);
      expect((await storefront(ctx)).cards[0]?.path).toBe('/zmien-nawyki');
      expect(await storefrontPaths(ctx)).toEqual(['/zmien-nawyki']);
      expect(await salesPagePath(ctx, 'course', 'nawyki')).toBe('/zmien-nawyki');
      expect(await salesPagePath(ctx, 'product', 'nawyki')).toBeNull();
      expect(await salesPagePath(ctx, 'course', 'a\u0000b')).toBeNull();
      // Not sold any more: the page stays, so its address still leads there.
      await archiveCourse(ctx, item.id);
      expect(await salesPagePath(ctx, 'course', 'nawyki')).toBe('/zmien-nawyki');
      await unpublishPage(ctx, id);
      expect(await salesPagePath(ctx, 'course', 'nawyki')).toBeNull();
    });
  });

  it('names one address per item in the sitemap, and none of a hidden course', async () => {
    await inTenant(randomUUID(), async (ctx) => {
      await publishedPage(ctx, '/zmien-nawyki', await newCourse(ctx, 'nawyki'));
      await publishedPage(ctx, '/tajne', await newCourse(ctx, 'ukryty', { visibility: 'hidden' }));
      await publishedPage(ctx, '/szkic', await newCourse(ctx, 'szkic', { publish: false }));
      const ebook = await createProduct(ctx, usage, {
        kind: 'file',
        title: 'Ebook',
        slug: 'ebook',
      });
      await publishedPage(ctx, '/ebook-szkic', { kind: 'product', id: ebook });
      await newCourse(ctx, 'bez-strony');
      const indexed = (await sitemapPages(ctx)).filter((page) => !page.noindex);
      expect(indexed.map((page) => page.path).sort()).toEqual([
        '/courses',
        '/courses/bez-strony',
        '/zmien-nawyki',
      ]);
    });
  });

  it('names the booking page with its open meeting types, even where nothing else is sold', async () => {
    await inTenant(randomUUID(), async (ctx) => {
      expect(await sitemapPages(ctx)).toEqual([]);
      await createMeetingType(ctx, MEETING);
      const closed = await createMeetingType(ctx, { ...MEETING, name: 'Zamknięta' });
      await setMeetingTypeActive(ctx, closed, false);
      expect((await sitemapPages(ctx)).map((page) => page.path)).toEqual([
        '/courses',
        '/booking',
        '/booking/konsultacja',
      ]);
    });
  });

  it('says what a package of meetings holds', async () => {
    await inTenant(randomUUID(), async (ctx) => {
      const typeId = await createMeetingType(ctx, MEETING);
      const id = await createProduct(ctx, usage, {
        title: 'Trzy rozmowy',
        slug: 'trzy',
        kind: 'meetings',
      });
      await setProductMeetings(ctx, id, { typeId, count: 3 });
      expect((await pageOffer(ctx, { kind: 'product', id }))?.contents).toEqual([
        { kind: 'meetings', title: '3 × Konsultacja (60 min)' },
      ]);
    });
  });
});

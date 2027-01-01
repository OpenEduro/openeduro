import { getMeetingType } from '@openeduro/booking';
import {
  coursePrice,
  getCourseBySlug,
  type CourseDetail,
  type LessonSummary,
} from '@openeduro/courses';
import type { TenantContext } from '@openeduro/platform';
import {
  getProduct,
  productSale,
  productSaleBySlug,
  type ProductDetail,
  type ProductKind,
  type ProductPrice,
} from '@openeduro/products';
import {
  catalogStatus,
  courseForSale,
  sellingRows,
  typeOf,
  type CatalogListRow,
  type CatalogListType,
} from './catalog-list';
import { itemKey, itemPagePaths } from './item-pages';

// What a platform shows of its offer to anyone (mockup Storefront, ADR 0041): only what the cart sells now, and only
// what the creator meant for buyers: never a file's name or a lesson's content.

export type StorefrontKind = 'course' | ProductKind;

/** The price it sells at now; `until` ends a promo. */
export interface StorefrontPrice extends ProductPrice {
  until: Date | null;
}

interface StorefrontBase {
  kind: StorefrontKind;
  id: string;
  title: string;
  slug: string;
  /** Its page on the platform's address; on a card, its sales page when it has one (ADR 0043). */
  path: string;
  coverFileId: string | null;
  price: StorefrontPrice;
}

export interface StorefrontCard extends StorefrontBase {
  /** Lessons of a course; null for a product. */
  lessonCount: number | null;
}

export interface Storefront {
  cards: StorefrontCard[];
  counts: Record<CatalogListType, number>;
  /** Matching items on all pages, and the page shown (a page past the end shows the last one). */
  total: number;
  page: number;
}

export interface StorefrontModule {
  title: string;
  description: string | null;
  lessons: Pick<LessonSummary, 'title' | 'kind' | 'freePreview'>[];
}

export interface StorefrontItem extends StorefrontBase {
  description: string | null;
  /** Rich text HTML after the allowlist (ADR 0035). */
  longDescription: string | null;
  /** The language of a course; null for a product. */
  language: string | null;
  /** Shown to anyone with the link, but kept out of the catalogue and of search engines. */
  hidden: boolean;
  accessDays: number | null;
  modules: StorefrontModule[];
  /** What a bundle holds. */
  contents: { kind: StorefrontKind; title: string }[];
}

/** A course or product as its sales page shows it (ADR 0043): on sale or not, seen by buyers or still a draft. */
export interface PageOffer extends Omit<StorefrontItem, 'price'> {
  /** Null when the cart does not sell it now. */
  price: StorefrontPrice | null;
  /** Whether anyone may see its program: false for a draft and a private course. */
  open: boolean;
}

export const STOREFRONT_PAGE_SIZE = 24;

const coursePath = (slug: string) => `/courses/${slug}`;
const productPath = (slug: string) => `/products/${slug}`;

const pathOf = (row: CatalogListRow, pages: ReadonlyMap<string, string>): string =>
  pages.get(itemKey(row.kind, row.id)) ??
  (row.kind === 'course' ? coursePath(row.slug) : productPath(row.slug));

/** The listed items, the newest first: on sale now, and not hidden. */
async function listedRows(context: TenantContext): Promise<CatalogListRow[]> {
  return (await sellingRows(context)).filter((row) => catalogStatus(row) === 'live');
}

/** A product's price now, with its promo. */
async function productPriceNow(
  context: TenantContext,
  id: string,
  now: Date,
): Promise<StorefrontPrice | null> {
  const sale = await productSale(context, id, now);
  return sale?.forSale && sale.price ? { ...sale.price, until: sale.promo?.endsAt ?? null } : null;
}

async function coursePriceNow(context: TenantContext, id: string): Promise<StorefrontPrice | null> {
  const sale = await coursePrice(context, id);
  return sale?.price ? { ...sale.price, until: null } : null;
}

export async function storefront(
  context: TenantContext,
  { type = 'all', page = 1 }: { type?: CatalogListType; page?: number } = {},
  now: Date = new Date(),
): Promise<Storefront> {
  const rows = await listedRows(context);
  const matching = type === 'all' ? rows : rows.filter((row) => typeOf(row) === type);
  const shown = Math.min(
    Math.max(1, page),
    Math.max(1, Math.ceil(matching.length / STOREFRONT_PAGE_SIZE)),
  );
  const pages = await itemPagePaths(context);
  const cards: StorefrontCard[] = [];
  // One read after another: they share the transaction's connection.
  for (const row of matching.slice(
    (shown - 1) * STOREFRONT_PAGE_SIZE,
    shown * STOREFRONT_PAGE_SIZE,
  )) {
    const course = row.kind === 'course';
    const price = course
      ? await coursePriceNow(context, row.id)
      : await productPriceNow(context, row.id, now);
    if (!price) continue;
    cards.push({
      kind: course ? 'course' : row.productKind,
      id: row.id,
      title: row.title,
      slug: row.slug,
      path: pathOf(row, pages),
      coverFileId: row.coverFileId,
      price,
      lessonCount: course ? row.lessonCount : null,
    });
  }
  const count = (of: CatalogListType) => rows.filter((row) => typeOf(row) === of).length;
  return {
    cards,
    counts: {
      all: rows.length,
      courses: count('courses'),
      files: count('files'),
      bundles: count('bundles'),
      meetings: count('meetings'),
    },
    total: matching.length,
    page: shown,
  };
}

/** The pages of the listed items, for the sitemap; none when the platform sells nothing. */
export async function storefrontPaths(context: TenantContext): Promise<string[]> {
  const pages = await itemPagePaths(context);
  return (await listedRows(context)).map((row) => pathOf(row, pages));
}

const programOf = (course: CourseDetail): StorefrontModule[] =>
  course.modules.map(({ title, description, lessons }) => ({
    title,
    description,
    lessons: lessons.map((lesson) => ({
      title: lesson.title,
      kind: lesson.kind,
      freePreview: lesson.freePreview,
    })),
  }));

/** What is on sale, as a public page of its own shows it. */
const onSale = ({ price, ...offer }: PageOffer): StorefrontItem | null =>
  price ? { ...offer, price } : null;

export async function courseOffer(
  context: TenantContext,
  course: CourseDetail,
): Promise<PageOffer> {
  const price = await coursePriceNow(context, course.id);
  return {
    kind: 'course',
    id: course.id,
    title: course.title,
    slug: course.slug,
    path: coursePath(course.slug),
    coverFileId: course.coverFileId,
    price: courseForSale({ ...course, price }) ? price : null,
    open: course.status === 'published' && course.visibility !== 'private',
    description: null,
    longDescription: course.longDescription,
    language: course.language,
    hidden: course.status !== 'published' || course.visibility !== 'public',
    accessDays: course.accessDays,
    modules: programOf(course),
    contents: [],
  };
}

export async function productOffer(
  context: TenantContext,
  product: ProductDetail,
  now: Date,
): Promise<PageOffer> {
  const contents: StorefrontItem['contents'] = [];
  for (const item of product.items) {
    const found =
      item.kind === 'course'
        ? await coursePrice(context, item.refId)
        : await productSale(context, item.refId, now);
    if (!found) continue;
    contents.push({ kind: 'kind' in found ? found.kind : 'course', title: found.title });
  }
  const type = product.meetings ? await getMeetingType(context, product.meetings.typeId) : null;
  if (product.meetings && type) {
    const title = `${product.meetings.count} × ${type.name} (${type.minutes} min)`;
    contents.push({ kind: 'meetings', title });
  }
  return {
    kind: product.kind,
    id: product.id,
    title: product.title,
    slug: product.slug,
    path: productPath(product.slug),
    coverFileId: product.coverFileId,
    price: await productPriceNow(context, product.id, now),
    open: product.status !== 'draft',
    description: product.description,
    longDescription: product.longDescription,
    language: null,
    hidden: product.status === 'draft',
    accessDays: null,
    modules: [],
    contents,
  };
}

/** A course's public page; null for one that the cart does not sell. */
export async function storefrontCourse(
  context: TenantContext,
  slug: string,
): Promise<StorefrontItem | null> {
  const course = await getCourseBySlug(context, slug);
  return course ? onSale(await courseOffer(context, course)) : null;
}

/** A product's public page; null for one that the cart does not sell. */
export async function storefrontProduct(
  context: TenantContext,
  slug: string,
  now: Date = new Date(),
): Promise<StorefrontItem | null> {
  const sale = await productSaleBySlug(context, slug, now);
  const product = sale?.forSale ? await getProduct(context, sale.productId) : null;
  return product ? onSale(await productOffer(context, product, now)) : null;
}

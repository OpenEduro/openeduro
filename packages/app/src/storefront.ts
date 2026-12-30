import {
  coursePrice,
  getCourse,
  getCourseBySlug,
  type CourseDetail,
  type LessonSummary,
} from '@openeduro/courses';
import type { TenantContext } from '@openeduro/platform';
import {
  getProduct,
  productSale,
  productSaleBySlug,
  type ProductKind,
  type ProductPrice,
} from '@openeduro/products';
import {
  catalogStatus,
  courseForSale,
  sellingRows,
  type CatalogListRow,
  type CatalogListType,
} from './catalog-list';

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
  /** Its page on the platform's address. */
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
  contents: { kind: 'course' | 'product'; title: string }[];
}

export const STOREFRONT_PAGE_SIZE = 24;

const coursePath = (slug: string) => `/courses/${slug}`;
const productPath = (slug: string) => `/products/${slug}`;

const typeOf = (row: CatalogListRow): Exclude<CatalogListType, 'all'> =>
  row.kind === 'course' ? 'courses' : row.productKind === 'bundle' ? 'bundles' : 'files';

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
      path: course ? coursePath(row.slug) : productPath(row.slug),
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
    },
    total: matching.length,
    page: shown,
  };
}

/** The pages of the listed items, for the sitemap; none when the platform sells nothing. */
export async function storefrontPaths(context: TenantContext): Promise<string[]> {
  return (await listedRows(context)).map((row) =>
    row.kind === 'course' ? coursePath(row.slug) : productPath(row.slug),
  );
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

/** A course's public page; null for one that the cart does not sell. */
export async function storefrontCourse(
  context: TenantContext,
  slug: string,
): Promise<StorefrontItem | null> {
  const course = await getCourseBySlug(context, slug);
  const price = course ? await coursePriceNow(context, course.id) : null;
  if (!course || !price || !courseForSale({ ...course, price })) return null;
  return {
    kind: 'course',
    id: course.id,
    title: course.title,
    slug: course.slug,
    path: coursePath(course.slug),
    coverFileId: course.coverFileId,
    price,
    description: null,
    longDescription: course.longDescription,
    language: course.language,
    hidden: course.visibility === 'hidden',
    accessDays: course.accessDays,
    modules: programOf(course),
    contents: [],
  };
}

/** A product's public page; null for one that the cart does not sell. */
export async function storefrontProduct(
  context: TenantContext,
  slug: string,
  now: Date = new Date(),
): Promise<StorefrontItem | null> {
  const sale = await productSaleBySlug(context, slug, now);
  if (!sale?.forSale || !sale.price) return null;
  const product = await getProduct(context, sale.productId);
  if (!product) return null;
  const contents: StorefrontItem['contents'] = [];
  for (const item of product.items) {
    const found =
      item.kind === 'course'
        ? await getCourse(context, item.refId)
        : await getProduct(context, item.refId);
    if (found) contents.push({ kind: item.kind, title: found.title });
  }
  return {
    kind: product.kind,
    id: product.id,
    title: product.title,
    slug: product.slug,
    path: productPath(product.slug),
    coverFileId: product.coverFileId,
    price: { ...sale.price, until: sale.promo?.endsAt ?? null },
    description: product.description,
    longDescription: product.longDescription,
    language: null,
    hidden: false,
    accessDays: null,
    modules: [],
    contents,
  };
}

import { listCourses, type CourseSummary } from '@openeduro/courses';
import {
  searchKey,
  type CourseCurrency,
  type CourseStatus,
  type CourseVisibility,
} from '@openeduro/courses/rules';
import { salesCounts } from '@openeduro/payments';
import type { TenantContext } from '@openeduro/platform';
import {
  listProducts,
  type ProductCurrency,
  type ProductKind,
  type ProductStatus,
  type ProductSummary,
} from '@openeduro/products';

// The creator panel "Produkty" (PLAN 3, D4): courses and products in one list. Each module lists its own items through
// its public function; this list merges them, then filters, sorts and pages in memory. That is fine for the hundreds of
// items one platform has; a platform with thousands would need a read model of its own.

export const CATALOG_LIST_TYPES = ['all', 'courses', 'files', 'bundles', 'meetings'] as const;
export type CatalogListType = (typeof CATALOG_LIST_TYPES)[number];

export const CATALOG_LIST_SORTS = ['name', 'type', 'price', 'sales', 'status', 'created'] as const;
export type CatalogListSort = (typeof CATALOG_LIST_SORTS)[number];

export const CATALOG_SORT_DIRECTIONS = ['asc', 'desc'] as const;
export type CatalogSortDirection = (typeof CATALOG_SORT_DIRECTIONS)[number];

/**
 * The status filter (ADR 0035), one list for both kinds: `live` is a published public course or an active product,
 * `hidden` and `private` are published courses seen that way, `retired` is a product sold no more.
 */
export const CATALOG_STATUSES = ['draft', 'live', 'hidden', 'private', 'retired'] as const;
export type CatalogStatus = (typeof CATALOG_STATUSES)[number];

/** The price filter (ADR 0035): free (0), paid (above 0), or a lead magnet. */
export const CATALOG_PRICES = ['free', 'paid', 'leadMagnet'] as const;
export type CatalogPrice = (typeof CATALOG_PRICES)[number];

/** Most rows on one page of the list. */
export const CATALOG_LIST_PAGE_SIZE_MAX = 100;

/** What chooses the rows, whatever page is shown. */
export interface CatalogFilter {
  type: CatalogListType;
  /** Part of a title, without case or Polish letters; the modules search it. */
  query?: string;
  status?: CatalogStatus;
  price?: CatalogPrice;
  /** Only what sells now, by the cart's rules. */
  onSale?: boolean;
  /** Only archived rows; without it, archived rows are left out (ADR 0035). */
  archived?: boolean;
  sort: CatalogListSort;
  dir: CatalogSortDirection;
}

export interface CatalogListOptions extends CatalogFilter {
  page: number;
  pageSize: number;
}

interface CatalogRowBase {
  id: string;
  title: string;
  slug: string;
  /** Null when the item has no price: a course not sold, or a product without one yet. */
  price: { amount: number; currency: CourseCurrency | ProductCurrency } | null;
  /** Paid orders that hold the item. */
  sales: number;
  /** Its cover, an image of the files module (ADR 0035). */
  coverFileId: string | null;
  archived: boolean;
  /** Whether the cart sells it now. */
  forSale: boolean;
  createdAt: Date;
  /** Where the panel edits it. */
  href: string;
}

export interface CatalogCourseRow extends CatalogRowBase {
  kind: 'course';
  status: CourseStatus;
  visibility: CourseVisibility;
  lessonCount: number;
}

export interface CatalogProductRow extends CatalogRowBase {
  kind: 'product';
  productKind: ProductKind;
  status: ProductStatus;
  leadMagnet: boolean;
}

export type CatalogListRow = CatalogCourseRow | CatalogProductRow;

export interface CatalogList {
  rows: CatalogListRow[];
  /** Rows of the type that match the query. */
  total: number;
  /** The page shown: a page past the end shows the last one. */
  page: number;
  /** Rows of each type that match the query, for the type filter. */
  counts: Record<CatalogListType, number>;
}

/** Rows read from a module at once (its largest page), and the most pages read: 2 000 courses and 2 000 products. */
const READ_PAGE_SIZE = 100;
const READ_PAGES_MAX = 20;

/** Every page of a module's list, up to the bound. One read after another: they share the transaction's connection. */
async function readAll<T>(read: (page: number) => Promise<{ items: T[]; total: number }>) {
  const items: T[] = [];
  for (let page = 1; page <= READ_PAGES_MAX; page += 1) {
    const found = await read(page);
    items.push(...found.items);
    if (found.items.length < READ_PAGE_SIZE || items.length >= found.total) break;
  }
  return items;
}

function courseRow(course: CourseSummary): CatalogCourseRow {
  return {
    kind: 'course',
    id: course.id,
    title: course.title,
    slug: course.slug,
    status: course.status,
    visibility: course.visibility,
    lessonCount: course.lessonCount,
    price: course.price ? { amount: course.price.amount, currency: course.price.currency } : null,
    sales: 0,
    coverFileId: course.coverFileId,
    archived: course.archivedAt !== null,
    forSale: courseForSale(course),
    createdAt: course.createdAt,
    href: `/admin/courses/${course.id}`,
  };
}

function productRow(product: ProductSummary): CatalogProductRow {
  return {
    kind: 'product',
    productKind: product.kind,
    id: product.id,
    title: product.title,
    slug: product.slug,
    status: product.status,
    leadMagnet: product.leadMagnet,
    price: product.price
      ? { amount: product.price.amount, currency: product.price.currency }
      : null,
    sales: 0,
    coverFileId: product.coverFileId,
    archived: product.archivedAt !== null,
    forSale: product.forSale,
    createdAt: product.createdAt,
    href: `/admin/products/${product.id}`,
  };
}

/** A course the cart sells (catalog.ts): published, not private, with a price, not archived. */
export function courseForSale(course: {
  status: string;
  visibility: string;
  price: unknown;
  archivedAt: Date | null;
}): boolean {
  return (
    course.status === 'published' &&
    course.visibility !== 'private' &&
    course.price !== null &&
    course.archivedAt === null
  );
}

/** The row's status as the status filter names it: a course's visibility, a product's status (ADR 0035). */
export function catalogStatus(row: CatalogListRow): CatalogStatus {
  if (row.status === 'draft') return 'draft';
  if (row.kind === 'product') return row.status === 'active' ? 'live' : 'retired';
  return row.visibility === 'public' ? 'live' : row.visibility;
}

function priceOf(row: CatalogListRow): CatalogPrice | null {
  if (row.kind === 'product' && row.leadMagnet) return 'leadMagnet';
  if (!row.price) return null;
  return row.price.amount === 0 ? 'free' : 'paid';
}

/** Whether the row passes the filters other than its type. */
function passes(row: CatalogListRow, filter: CatalogFilter): boolean {
  if (row.archived !== (filter.archived ?? false)) return false;
  if (filter.status && catalogStatus(row) !== filter.status) return false;
  if (filter.onSale && !row.forSale) return false;
  if (!filter.price) return true;
  const price = priceOf(row);
  // A lead magnet costs 0: it is free too.
  return price === filter.price || (filter.price === 'free' && price === 'leadMagnet');
}

const TYPE_OF = { file: 'files', bundle: 'bundles', meetings: 'meetings' } as const;

/** The list's type a row belongs to. */
export function typeOf(row: CatalogListRow): Exclude<CatalogListType, 'all'> {
  if (row.kind === 'course') return 'courses';
  return TYPE_OF[row.productKind];
}

const TYPE_ORDER: readonly Exclude<CatalogListType, 'all'>[] = [
  'courses',
  'files',
  'bundles',
  'meetings',
];

/** Drafts first, then what is published or active, then what is out of sight, then what was retired. */
function statusRank(row: CatalogListRow): number {
  if (row.status === 'draft') return 0;
  if (row.kind === 'product') return row.status === 'active' ? 1 : 4;
  return { public: 1, hidden: 2, private: 3 }[row.visibility];
}

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Name, then id: the order of rows that are equal by the sorted column, whichever way it goes. */
const byName = (a: CatalogListRow, b: CatalogListRow) =>
  compareText(searchKey(a.title), searchKey(b.title)) || compareText(a.id, b.id);

const PRIMARY: Record<
  Exclude<CatalogListSort, 'name' | 'price'>,
  (a: CatalogListRow, b: CatalogListRow) => number
> = {
  type: (a, b) => TYPE_ORDER.indexOf(typeOf(a)) - TYPE_ORDER.indexOf(typeOf(b)),
  sales: (a, b) => a.sales - b.sales,
  status: (a, b) => statusRank(a) - statusRank(b),
  created: (a, b) => a.createdAt.getTime() - b.createdAt.getTime(),
};

/** The rows sorted; what has no price comes last whichever way prices go. */
function sorted(rows: readonly CatalogListRow[], sort: CatalogListSort, dir: CatalogSortDirection) {
  const sign = dir === 'asc' ? 1 : -1;
  const compare = (a: CatalogListRow, b: CatalogListRow): number => {
    if (sort === 'name') return sign * byName(a, b);
    if (sort === 'price') {
      if (!a.price || !b.price) return (a.price ? -1 : 0) + (b.price ? 1 : 0) || byName(a, b);
      const price =
        a.price.amount - b.price.amount || compareText(a.price.currency, b.price.currency);
      return sign * price || byName(a, b);
    }
    return sign * PRIMARY[sort](a, b) || byName(a, b);
  };
  return [...rows].sort(compare);
}

/** The rows with their sales counted by payments. */
async function withSales(
  context: TenantContext,
  rows: readonly CatalogListRow[],
): Promise<CatalogListRow[]> {
  const sales = await salesCounts(
    context,
    rows.map((row) => ({ kind: row.kind, refId: row.id })),
  );
  return rows.map((row, index) => ({ ...row, sales: sales[index] ?? 0 }));
}

function assertFilter({ type, sort, dir, status, price }: CatalogFilter): void {
  if (
    !CATALOG_LIST_TYPES.includes(type) ||
    !CATALOG_LIST_SORTS.includes(sort) ||
    !CATALOG_SORT_DIRECTIONS.includes(dir) ||
    (status !== undefined && !CATALOG_STATUSES.includes(status)) ||
    (price !== undefined && !CATALOG_PRICES.includes(price))
  ) {
    throw new RangeError('Invalid catalog list options');
  }
}

function assertOptions({ page, pageSize, ...filter }: CatalogListOptions): void {
  assertFilter(filter);
  if (
    !Number.isSafeInteger(page) ||
    page < 1 ||
    !Number.isSafeInteger(pageSize) ||
    pageSize < 1 ||
    pageSize > CATALOG_LIST_PAGE_SIZE_MAX
  ) {
    throw new RangeError('Invalid catalog list options');
  }
}

/** Every course and product that passes the filters other than the type, with the counts of each type. */
async function filteredRows(context: TenantContext, filter: CatalogFilter) {
  const { type, query } = filter;
  const courses = await readAll(async (page) => {
    const found = await listCourses(context, { query, page, pageSize: READ_PAGE_SIZE });
    return { items: found.courses, total: found.total };
  });
  const products = await readAll(async (page) => {
    const found = await listProducts(context, { query, page, pageSize: READ_PAGE_SIZE });
    return { items: found.products, total: found.total };
  });
  const all = [...courses.map(courseRow), ...products.map(productRow)].filter((row) =>
    passes(row, filter),
  );
  const counts = {
    all: all.length,
    courses: all.filter((row) => typeOf(row) === 'courses').length,
    files: all.filter((row) => typeOf(row) === 'files').length,
    bundles: all.filter((row) => typeOf(row) === 'bundles').length,
    meetings: all.filter((row) => typeOf(row) === 'meetings').length,
  };
  const matching = type === 'all' ? all : all.filter((row) => typeOf(row) === type);
  return { matching, counts };
}

/**
 * The platform's courses and products as the panel lists them (PLAN 3, D4; ADR 0035): by type, title, status, price,
 * sale and archive, sorted by any column, a page at a time, with each item's sales from payments.
 */
export async function catalogList(
  context: TenantContext,
  options: CatalogListOptions,
): Promise<CatalogList> {
  assertOptions(options);
  const { sort, dir, pageSize } = options;
  const { matching, counts } = await filteredRows(context, options);
  const total = matching.length;
  const page = Math.min(options.page, Math.max(1, Math.ceil(total / pageSize)));
  const window = (rows: readonly CatalogListRow[]) =>
    rows.slice((page - 1) * pageSize, page * pageSize);
  // Sales are counted for every row only when they decide the order; otherwise for the page shown.
  const rows =
    sort === 'sales'
      ? window(sorted(await withSales(context, matching), sort, dir))
      : await withSales(context, window(sorted(matching, sort, dir)));
  return { rows, total, page, counts };
}

/** Every row of the filter at once, sorted, with sales: the CSV and "select all" of the list (ADR 0035). */
export async function catalogRows(
  context: TenantContext,
  filter: CatalogFilter,
): Promise<CatalogListRow[]> {
  assertFilter(filter);
  const { matching } = await filteredRows(context, filter);
  return sorted(await withSales(context, matching), filter.sort, filter.dir);
}

/** What a page can sell; `free` is a product priced at 0, which a page may give for an email (ADR 0044). */
export interface PageItem {
  kind: 'course' | 'product';
  id: string;
  title: string;
  free: boolean;
}

/** Every course and product that is not archived, by title: what a sales page can sell (ADR 0043). */
export async function catalogItems(context: TenantContext): Promise<PageItem[]> {
  const filter = { type: 'all', sort: 'name', dir: 'asc' } as const;
  const { matching } = await filteredRows(context, filter);
  return sorted(matching, filter.sort, filter.dir).map(({ kind, id, title, price }) => ({
    kind,
    id,
    title,
    free: kind === 'product' && price?.amount === 0,
  }));
}

/** What the cart sells now, the newest first, without sales: the public catalogue (ADR 0041). */
export async function sellingRows(context: TenantContext): Promise<CatalogListRow[]> {
  const filter = { type: 'all', onSale: true, sort: 'created', dir: 'desc' } as const;
  return sorted((await filteredRows(context, filter)).matching, filter.sort, filter.dir);
}

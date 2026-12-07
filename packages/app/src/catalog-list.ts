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

export const CATALOG_LIST_TYPES = ['all', 'courses', 'files', 'bundles'] as const;
export type CatalogListType = (typeof CATALOG_LIST_TYPES)[number];

export const CATALOG_LIST_SORTS = ['name', 'type', 'price', 'sales', 'status', 'created'] as const;
export type CatalogListSort = (typeof CATALOG_LIST_SORTS)[number];

export const CATALOG_SORT_DIRECTIONS = ['asc', 'desc'] as const;
export type CatalogSortDirection = (typeof CATALOG_SORT_DIRECTIONS)[number];

/** Most rows on one page of the list. */
export const CATALOG_LIST_PAGE_SIZE_MAX = 100;

export interface CatalogListOptions {
  type: CatalogListType;
  /** Part of a title, without case or Polish letters; the modules search it. */
  query?: string;
  sort: CatalogListSort;
  dir: CatalogSortDirection;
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
    createdAt: product.createdAt,
    href: `/admin/products/${product.id}`,
  };
}

function typeOf(row: CatalogListRow): Exclude<CatalogListType, 'all'> {
  if (row.kind === 'course') return 'courses';
  return row.productKind === 'bundle' ? 'bundles' : 'files';
}

const TYPE_ORDER: readonly Exclude<CatalogListType, 'all'>[] = ['courses', 'files', 'bundles'];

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

function assertOptions({ type, sort, dir, page, pageSize }: CatalogListOptions): void {
  if (
    !CATALOG_LIST_TYPES.includes(type) ||
    !CATALOG_LIST_SORTS.includes(sort) ||
    !CATALOG_SORT_DIRECTIONS.includes(dir) ||
    !Number.isSafeInteger(page) ||
    page < 1 ||
    !Number.isSafeInteger(pageSize) ||
    pageSize < 1 ||
    pageSize > CATALOG_LIST_PAGE_SIZE_MAX
  ) {
    throw new RangeError('Invalid catalog list options');
  }
}

/**
 * The platform's courses and products as the panel lists them (PLAN 3, D4): by type and title, sorted by any column,
 * a page at a time, with each item's sales from payments.
 */
export async function catalogList(
  context: TenantContext,
  options: CatalogListOptions,
): Promise<CatalogList> {
  assertOptions(options);
  const { type, query, sort, dir, pageSize } = options;
  const courses = await readAll(async (page) => {
    const found = await listCourses(context, { query, page, pageSize: READ_PAGE_SIZE });
    return { items: found.courses, total: found.total };
  });
  const products = await readAll(async (page) => {
    const found = await listProducts(context, { query, page, pageSize: READ_PAGE_SIZE });
    return { items: found.products, total: found.total };
  });
  const all: CatalogListRow[] = [...courses.map(courseRow), ...products.map(productRow)];
  const counts = {
    all: all.length,
    courses: all.filter((row) => typeOf(row) === 'courses').length,
    files: all.filter((row) => typeOf(row) === 'files').length,
    bundles: all.filter((row) => typeOf(row) === 'bundles').length,
  };
  const matching = type === 'all' ? all : all.filter((row) => typeOf(row) === type);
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

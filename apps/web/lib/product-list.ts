// Browser-safe: the panel "Produkty" (PLAN 3, D4; mockups ProductList and CourseList) imports this file for its
// address, sorting and labels. It takes only types from `@openeduro/app`, whose entry point loads the database layer;
// `catalogList` checks the options again.
import type {
  CatalogFilter,
  CatalogListRow,
  CatalogListSort,
  CatalogListType,
  CatalogPrice,
  CatalogSortDirection,
  CatalogStatus,
} from '@openeduro/app';
import type { LimitedCreation } from '@openeduro/platform';
import type { ProductKind } from '@openeduro/products/rules';
import { searchTerm } from './course-forms';

export const PRODUCTS_PATH = '/admin/products';

/**
 * Rows per page. The mockups show 5; the workspace (ADR 0035) shows 20, so bulk actions reach more than a handful.
 */
export const PRODUCT_LIST_PAGE_SIZE = 20;

/** The status filter's options, as `catalogList` knows them (ADR 0035). */
export const PRODUCT_LIST_STATUSES = [
  'draft',
  'live',
  'hidden',
  'private',
  'retired',
] as const satisfies readonly CatalogStatus[];

/** The price filter's options; "free" includes lead magnets. */
export const PRODUCT_LIST_PRICES = [
  'free',
  'paid',
  'leadMagnet',
] as const satisfies readonly CatalogPrice[];

/** The type filter's tabs, in the mockup's order. */
export const PRODUCT_LIST_TYPES = [
  'all',
  'courses',
  'files',
  'bundles',
  'meetings',
] as const satisfies readonly CatalogListType[];

/** The sortable columns, in the table's order; "Dodano" is the date. */
export const PRODUCT_LIST_SORTS = [
  'name',
  'type',
  'price',
  'sales',
  'status',
  'created',
] as const satisfies readonly CatalogListSort[];

const DIRECTIONS = ['asc', 'desc'] as const satisfies readonly CatalogSortDirection[];

export interface ProductListState {
  type: CatalogListType;
  sort: CatalogListSort;
  dir: CatalogSortDirection;
  page: number;
  query: string;
  status: CatalogStatus | null;
  price: CatalogPrice | null;
  /** Only what the cart sells now. */
  onSale: boolean;
  /** The archive instead of the list. */
  archived: boolean;
}

export const PRODUCT_LIST_DEFAULTS: ProductListState = {
  type: 'all',
  sort: 'name',
  dir: 'asc',
  page: 1,
  query: '',
  status: null,
  price: null,
  onSale: false,
  archived: false,
};

type SearchParams = Record<string, string | string[] | undefined>;

function single(value: string | string[] | undefined): string {
  return typeof value === 'string' ? value : '';
}

function oneOf<T extends string, F>(allowed: readonly T[], value: string, fallback: F): T | F {
  return allowed.find((item) => item === value) ?? fallback;
}

/**
 * The list as its address asks for it (`?type=…&q=…&status=…&price=…&sale=1&archived=1&sort=…&dir=…&page=…`); what it
 * does not know is the default.
 */
export function productListParams(params: SearchParams): ProductListState {
  const page = Number(single(params.page));
  return {
    type: oneOf(PRODUCT_LIST_TYPES, single(params.type), PRODUCT_LIST_DEFAULTS.type),
    sort: oneOf(PRODUCT_LIST_SORTS, single(params.sort), PRODUCT_LIST_DEFAULTS.sort),
    dir: oneOf(DIRECTIONS, single(params.dir), PRODUCT_LIST_DEFAULTS.dir),
    page: Number.isSafeInteger(page) && page > 1 ? page : 1,
    query: searchTerm(single(params.q)),
    status: oneOf(PRODUCT_LIST_STATUSES, single(params.status), null),
    price: oneOf(PRODUCT_LIST_PRICES, single(params.price), null),
    onSale: single(params.sale) === '1',
    archived: single(params.archived) === '1',
  };
}

/** The address's parameters of `state`, without what is the default; a saved view leaves the page out. */
function listParams(state: ProductListState, { page }: { page: boolean }): URLSearchParams {
  const params = new URLSearchParams();
  if (state.type !== PRODUCT_LIST_DEFAULTS.type) params.set('type', state.type);
  if (state.query) params.set('q', state.query);
  if (state.status) params.set('status', state.status);
  if (state.price) params.set('price', state.price);
  if (state.onSale) params.set('sale', '1');
  if (state.archived) params.set('archived', '1');
  if (state.sort !== PRODUCT_LIST_DEFAULTS.sort) params.set('sort', state.sort);
  if (state.dir !== PRODUCT_LIST_DEFAULTS.dir) params.set('dir', state.dir);
  if (page && state.page > 1) params.set('page', String(state.page));
  return params;
}

/** What a saved view keeps (ADR 0035): the list's address without its page; opened, it is read like the address. */
export function viewQuery(state: ProductListState): string {
  return listParams(state, { page: false }).toString();
}

/** How many filters narrow the list (status, price, on sale, archive), for the "Filtry" button. */
export function activeFilterCount(state: ProductListState): number {
  return [state.status, state.price, state.onSale || null, state.archived || null].filter(
    (value) => value !== null,
  ).length;
}

/** The filter `catalogList` and the CSV export take, without what is not set. */
export function catalogFilter(state: ProductListState): CatalogFilter {
  return {
    type: state.type,
    sort: state.sort,
    dir: state.dir,
    ...(state.query ? { query: state.query } : {}),
    ...(state.status ? { status: state.status } : {}),
    ...(state.price ? { price: state.price } : {}),
    ...(state.onSale ? { onSale: true } : {}),
    ...(state.archived ? { archived: true } : {}),
  };
}

/** The address of the list in `state`, without what is the default. */
export function productListHref(state: ProductListState): string {
  const search = listParams(state, { page: true }).toString();
  return search ? `${PRODUCTS_PATH}?${search}` : PRODUCTS_PATH;
}

/** Columns read from the top: the most sales and the newest first; the others from A, the first type or the lowest. */
const DESCENDING_FIRST: readonly CatalogListSort[] = ['sales', 'created'];

/** The sort after a click on a column's header: the sorted column turns around, another starts its natural way. */
export function nextSort(
  current: { sort: CatalogListSort; dir: CatalogSortDirection },
  column: CatalogListSort,
): { sort: CatalogListSort; dir: CatalogSortDirection } {
  if (current.sort === column) return { sort: column, dir: current.dir === 'asc' ? 'desc' : 'asc' };
  return { sort: column, dir: DESCENDING_FIRST.includes(column) ? 'desc' : 'asc' };
}

/** `aria-sort` of a column's header: only the sorted column has one. */
export function ariaSort(
  current: { sort: CatalogListSort; dir: CatalogSortDirection },
  column: CatalogListSort,
): 'ascending' | 'descending' | undefined {
  if (current.sort !== column) return undefined;
  return current.dir === 'asc' ? 'ascending' : 'descending';
}

export type ProductTypeLabel = 'course' | ProductKind;

/** The row's "Typ". */
export function productTypeLabel(
  row: Pick<CatalogListRow, 'kind'> & { productKind?: ProductKind },
): ProductTypeLabel {
  return row.kind === 'course' ? 'course' : (row.productKind ?? 'file');
}

/** What "+ Nowy" offers; the products' screens open with the kind chosen. */
export const NEW_ITEMS: readonly {
  item: ProductTypeLabel;
  href: string;
  limit: Extract<LimitedCreation, 'course' | 'product'>;
}[] = [
  { item: 'course', href: '/admin/courses/new', limit: 'course' },
  { item: 'file', href: `${PRODUCTS_PATH}/new?kind=file`, limit: 'product' },
  { item: 'bundle', href: `${PRODUCTS_PATH}/new?kind=bundle`, limit: 'product' },
  { item: 'meetings', href: `${PRODUCTS_PATH}/new?kind=meetings`, limit: 'product' },
];

/**
 * The "Kup" link of a row (ADR 0032 D2, 0035): the checkout on the platform's own address with the item put in the
 * cart. A product has no page of its own yet, so this is also its preview.
 */
export function buyLink(origin: string, row: Pick<CatalogListRow, 'kind' | 'slug'>): string {
  return `${origin}/checkout?add=${row.kind}:${encodeURIComponent(row.slug)}`;
}

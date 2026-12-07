// Browser-safe: the panel "Produkty" (PLAN 3, D4; mockups ProductList and CourseList) imports this file for its
// address, sorting and labels. It takes only types from `@openeduro/app`, whose entry point loads the database layer;
// `catalogList` checks the options again.
import type {
  CatalogListRow,
  CatalogListSort,
  CatalogListType,
  CatalogSortDirection,
} from '@openeduro/app';
import type { LimitedCreation } from '@openeduro/platform';
import { searchTerm } from './course-forms';

export const PRODUCTS_PATH = '/admin/products';

/** Rows per page of the list (mockups ProductList and CourseList). */
export const PRODUCT_LIST_PAGE_SIZE = 5;

/** The type filter's tabs, in the mockup's order. */
export const PRODUCT_LIST_TYPES = [
  'all',
  'courses',
  'files',
  'bundles',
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
}

export const PRODUCT_LIST_DEFAULTS: ProductListState = {
  type: 'all',
  sort: 'name',
  dir: 'asc',
  page: 1,
  query: '',
};

type SearchParams = Record<string, string | string[] | undefined>;

function single(value: string | string[] | undefined): string {
  return typeof value === 'string' ? value : '';
}

function oneOf<T extends string>(allowed: readonly T[], value: string, fallback: T): T {
  return allowed.find((item) => item === value) ?? fallback;
}

/** The list as its address asks for it (`?type=…&q=…&sort=…&dir=…&page=…`); what it does not know is the default. */
export function productListParams(params: SearchParams): ProductListState {
  const page = Number(single(params.page));
  return {
    type: oneOf(PRODUCT_LIST_TYPES, single(params.type), PRODUCT_LIST_DEFAULTS.type),
    sort: oneOf(PRODUCT_LIST_SORTS, single(params.sort), PRODUCT_LIST_DEFAULTS.sort),
    dir: oneOf(DIRECTIONS, single(params.dir), PRODUCT_LIST_DEFAULTS.dir),
    page: Number.isSafeInteger(page) && page > 1 ? page : 1,
    query: searchTerm(single(params.q)),
  };
}

/** The address of the list in `state`, without what is the default. */
export function productListHref(state: ProductListState): string {
  const params = new URLSearchParams();
  if (state.type !== PRODUCT_LIST_DEFAULTS.type) params.set('type', state.type);
  if (state.query) params.set('q', state.query);
  if (state.sort !== PRODUCT_LIST_DEFAULTS.sort) params.set('sort', state.sort);
  if (state.dir !== PRODUCT_LIST_DEFAULTS.dir) params.set('dir', state.dir);
  if (state.page > 1) params.set('page', String(state.page));
  const search = params.toString();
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

export type ProductTypeLabel = 'course' | 'file' | 'bundle';

/** The row's "Typ". */
export function productTypeLabel(
  row: Pick<CatalogListRow, 'kind'> & { productKind?: 'file' | 'bundle' },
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
];

'use client';

import type { CatalogListRow, CatalogListSort, CatalogListType } from '@openeduro/app';
import { Alert, Button, cn, EmptyState, Input, Link } from '@openeduro/ui';
import { BookOpen, ChevronLeft, ChevronRight, Package, Search } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useId, useRef, useState, useTransition } from 'react';
import { pageCount, searchTerm } from '../../../../../../lib/course-forms';
import {
  NEW_ITEMS,
  PRODUCT_LIST_PAGE_SIZE,
  PRODUCT_LIST_TYPES,
  nextSort,
  productListHref,
  type ProductListState,
  type ProductTypeLabel,
} from '../../../../../../lib/product-list';
import { pageButtons, pageRange } from '../../../../../../lib/student-forms';
import { NewMenu } from './new-menu';
import { ProductTable } from './product-table';

type WithIsoDate<Row> = Row extends unknown
  ? Omit<Row, 'createdAt'> & { createdAt: string }
  : never;

/** A row of the list as the server sends it: the date as an ISO string. */
export type ProductListRow = WithIsoDate<CatalogListRow>;

/** A hosted edition's limits that are reached; null where one more can be created. */
export interface ProductLimits {
  course: { used: number; limit: number } | null;
  product: { used: number; limit: number } | null;
}

/** The pause after typing before the list is searched on the server. */
const SEARCH_DELAY_MS = 300;

const focusRing =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

/**
 * The panel "Produkty" (PLAN 3, D4; mockups ProductList and CourseList): the type tabs, search, sorting and the page
 * live in the address and the server answers; while it does, the table is marked busy.
 */
export function ProductList({
  rows,
  total,
  typeTotal,
  counts,
  state,
  limits,
  timeZone,
}: {
  rows: readonly ProductListRow[];
  /** Rows of the type found by the search. */
  total: number;
  /** All the rows of the type; none shows the empty state. */
  typeTotal: number;
  counts: Record<CatalogListType, number>;
  state: ProductListState;
  limits: ProductLimits;
  timeZone: string;
}) {
  const t = useTranslations('web.products.list');
  const router = useRouter();
  const [input, setInput] = useState(state.query);
  const [pending, startTransition] = useTransition();
  const sent = useRef(state.query);
  const searchRef = useRef<HTMLInputElement>(null);
  const searchId = useId();

  // Back and forward change the address, not the field: follow them, but never undo what is being typed.
  useEffect(() => {
    if (state.query === sent.current) return;
    sent.current = state.query;
    setInput(state.query);
  }, [state.query]);

  const show = useCallback(
    (next: ProductListState) => {
      sent.current = next.query;
      startTransition(() => {
        router.replace(productListHref(next), { scroll: false });
      });
    },
    [router],
  );

  useEffect(() => {
    const term = searchTerm(input);
    if (term === sent.current) return;
    const timer = setTimeout(() => show({ ...state, query: term, page: 1 }), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [input, show, state]);

  // A tab, a header or a page clicked while the search waits for its pause takes what is typed, in one navigation.
  const typed = searchTerm(input);
  const go = (change: Partial<ProductListState>) =>
    show({ ...state, query: typed, page: 1, ...change });

  function clearSearch() {
    setInput('');
    go({ query: '' });
    searchRef.current?.focus();
  }

  const pages = pageCount(total, PRODUCT_LIST_PAGE_SIZE);
  const range = pageRange(state.page, total, PRODUCT_LIST_PAGE_SIZE);
  const limitNotice = (['course', 'product'] as const).flatMap((kind) => {
    const reached = limits[kind];
    return reached ? [{ kind, ...reached }] : [];
  });
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        <NewMenu label={t('new')} limits={limits} />
      </div>
      <div
        role="group"
        aria-label={t('types.label')}
        className="flex flex-wrap gap-1 border-b border-border"
      >
        {PRODUCT_LIST_TYPES.map((type) => (
          <button
            key={type}
            type="button"
            aria-pressed={state.type === type}
            onClick={() => go({ type })}
            className={cn(
              '-mb-px border-b-2 px-4 py-2 text-sm font-medium',
              focusRing,
              state.type === type
                ? 'border-primary text-primary'
                : 'border-transparent text-text-secondary hover:text-text-primary',
            )}
          >
            {t(`types.${type}`, { count: counts[type] })}
          </button>
        ))}
      </div>
      {limitNotice.map(({ kind, used, limit }) => (
        <Alert key={kind} tone="info">
          <strong>{t('limit')}</strong>{' '}
          {t(kind === 'course' ? 'limitCourses' : 'limitProducts', { used, limit })}
        </Alert>
      ))}
      {typeTotal === 0 ? (
        <EmptyList type={state.type} limits={limits} />
      ) : (
        <div className="flex flex-col gap-4">
          <div role="search" className="relative max-w-md min-w-60">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <label htmlFor={searchId} className="sr-only">
              {t('search')}
            </label>
            <Input
              ref={searchRef}
              id={searchId}
              type="search"
              placeholder={t('search')}
              value={input}
              onChange={(event) => setInput(event.target.value)}
              className="pl-9"
            />
          </div>
          {rows.length === 0 ? (
            <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border-strong p-8 text-center">
              <strong className="font-semibold">{t('noResults', { query: state.query })}</strong>
              <span className="text-text-secondary">{t('noResultsHint')}</span>
              <Button variant="outline" size="sm" onClick={clearSearch}>
                {t('clearSearch')}
              </Button>
            </div>
          ) : (
            <ProductTable
              rows={rows}
              sort={state}
              onSort={(column: CatalogListSort) => go(nextSort(state, column))}
              busy={pending}
              timeZone={timeZone}
            />
          )}
          <p role="status" className="sr-only">
            {pending
              ? t('loading')
              : rows.length === 0
                ? t('noResults', { query: state.query })
                : t('pagination.range', range)}
          </p>
          {rows.length > 0 ? (
            <Pagination
              page={state.page}
              pages={pages}
              range={range}
              onPage={(page) => go({ page })}
            />
          ) : null}
        </div>
      )}
    </div>
  );
}

/** Mockup ProductList's pages: "1–5 z 12", then ‹, the page buttons and ›. */
function Pagination({
  page,
  pages,
  range,
  onPage,
}: {
  page: number;
  pages: number;
  range: { from: number; to: number; total: number };
  onPage: (page: number) => void;
}) {
  const t = useTranslations('web.products.list.pagination');
  return (
    <nav aria-label={t('label')} className="flex flex-wrap items-center justify-between gap-3">
      <span className="text-text-secondary">{t('range', range)}</span>
      {pages > 1 ? (
        <div className="flex gap-1">
          <Button
            variant="outline"
            size="icon"
            aria-label={t('previous')}
            // Not `disabled`: a button that is disabled while it has the focus drops it.
            aria-disabled={page <= 1 || undefined}
            onClick={() => {
              if (page > 1) onPage(page - 1);
            }}
          >
            <ChevronLeft aria-hidden="true" />
          </Button>
          {pageButtons(page, pages).map((each, index) =>
            each === 'gap' ? (
              <span key={`gap-${index}`} aria-hidden="true" className="self-center px-1">
                …
              </span>
            ) : (
              <Button
                key={each}
                variant="outline"
                aria-label={t('page', { page: each })}
                aria-current={each === page ? 'page' : undefined}
                onClick={() => onPage(each)}
                className={cn(
                  'min-w-9 px-2 tabular-nums',
                  each === page && 'border border-primary bg-accent text-accent-foreground',
                )}
              >
                {each}
              </Button>
            ),
          )}
          <Button
            variant="outline"
            size="icon"
            aria-label={t('next')}
            aria-disabled={page >= pages || undefined}
            onClick={() => {
              if (page < pages) onPage(page + 1);
            }}
          >
            <ChevronRight aria-hidden="true" />
          </Button>
        </div>
      ) : null}
    </nav>
  );
}

/** What the empty state of each type creates; "Wszystkie" offers "+ Nowy". */
const FIRST_ITEM: Record<CatalogListType, ProductTypeLabel | null> = {
  all: null,
  courses: 'course',
  files: 'file',
  bundles: 'bundle',
};

/**
 * The empty state of a type: the course list's wording for courses, the product list's for the rest. Its action
 * creates the first one, unless a hosted edition's limit is reached.
 */
function EmptyList({ type, limits }: { type: CatalogListType; limits: ProductLimits }) {
  const t = useTranslations('web.products.list');
  const created = NEW_ITEMS.find(({ item }) => item === FIRST_ITEM[type]);
  const label = t(`empty.${type}.action`);
  const action = !created ? (
    <NewMenu label={label} limits={limits} />
  ) : limits[created.limit] ? (
    <Button disabled>{label}</Button>
  ) : (
    <Button asChild>
      <Link href={created.href}>{label}</Link>
    </Button>
  );
  return (
    <EmptyState
      icon={type === 'courses' ? <BookOpen /> : <Package />}
      title={t(`empty.${type}.title`)}
      description={t(`empty.${type}.description`)}
      action={action}
    />
  );
}

'use client';

import type {
  CatalogListRow,
  CatalogListSort,
  CatalogListType,
  CatalogStatusAction,
} from '@openeduro/app';
import { Alert, Button, cn, EmptyState, Input, Link } from '@openeduro/ui';
import {
  Archive,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Download,
  Package,
  Search,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useId, useRef, useState, useTransition } from 'react';
import { pageCount, searchTerm } from '../../../../../../lib/course-forms';
import {
  NEW_ITEMS,
  PRODUCT_LIST_PAGE_SIZE,
  PRODUCT_LIST_TYPES,
  PRODUCTS_PATH,
  activeFilterCount,
  buyLink,
  nextSort,
  productListHref,
  viewQuery,
  type ProductListState,
  type ProductTypeLabel,
} from '../../../../../../lib/product-list';
import { settle } from '../../../../../../lib/product-list-actions';
import { pageButtons, pageRange } from '../../../../../../lib/student-forms';
import { changeStatusAction, duplicateItemAction } from './actions';
import { BulkBar } from './bulk-bar';
import { DeleteDialog } from './delete-dialog';
import { FilterBar } from './filter-bar';
import { useFailureText, useListFeedback } from './list-feedback';
import { NewMenu } from './new-menu';
import { ProductCards } from './product-cards';
import { ProductTable } from './product-table';
import type { RowHandlers } from './row-menu';
import { SavedViews, type SavedView } from './saved-views';
import { useSelection } from './selection';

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

/** Where a copy opens: the editor of its kind. */
function editorOf(row: Pick<ProductListRow, 'kind'>, id: string): string {
  return row.kind === 'course' ? `/admin/courses/${id}` : `${PRODUCTS_PATH}/${id}`;
}

/**
 * The panel "Produkty" as a workspace (PLAN 3, D4, ADR 0035; mockups ProductList and CourseList): the type tabs,
 * search, filters, sorting and the page live in the address and the server answers; while it does, the list is marked
 * busy. Rows are selected for bulk status changes and each has a "⋯" menu; phones get cards instead of the table.
 */
export function ProductList({
  rows,
  total,
  typeTotal,
  counts,
  state,
  limits,
  timeZone,
  origin,
  mediaBase,
  views,
}: {
  rows: readonly ProductListRow[];
  /** Rows of the type found by the search and filters. */
  total: number;
  /** All the rows of the type outside the archive; none shows the empty state. */
  typeTotal: number;
  counts: Record<CatalogListType, number>;
  state: ProductListState;
  limits: ProductLimits;
  timeZone: string;
  /** The platform's own origin, for "Kup" links and previews. */
  origin: string;
  /** Where covers are served (`/media/<tenant>`). */
  mediaBase: string;
  views: readonly SavedView[];
}) {
  const t = useTranslations('web.products.list');
  const router = useRouter();
  const [input, setInput] = useState(state.query);
  const [pending, startTransition] = useTransition();
  const sent = useRef(state.query);
  // Searches this field sent and that may still answer: a late answer to an older one must not undo newer typing.
  const asked = useRef(new Set<string>());
  const searchRef = useRef<HTMLInputElement>(null);
  const searchId = useId();

  // Back and forward (or a saved view) change the address, not the field: follow them, but never undo what is being
  // typed. The field's own latest search clears the older ones; an older one landing late is ignored.
  useEffect(() => {
    if (state.query === sent.current) {
      asked.current.clear();
      return;
    }
    if (asked.current.has(state.query)) return;
    sent.current = state.query;
    setInput(state.query);
  }, [state.query]);

  // The list as last asked for: a second filter changed before the first one's page arrives builds on the first.
  const requested = useRef(state);
  useEffect(() => {
    if (!pending) requested.current = state;
  }, [state, pending]);

  const show = useCallback(
    (next: ProductListState) => {
      requested.current = next;
      asked.current.add(sent.current);
      sent.current = next.query;
      startTransition(() => {
        router.replace(productListHref(next), { scroll: false });
      });
    },
    [router],
  );

  // The search waiting for its pause; a link followed meanwhile cancels it, so it cannot pull the page back.
  const waiting = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    const term = searchTerm(input);
    if (term === sent.current) return;
    const timer = setTimeout(
      () => show({ ...requested.current, query: term, page: 1 }),
      SEARCH_DELAY_MS,
    );
    waiting.current = timer;
    return () => clearTimeout(timer);
  }, [input, show]);

  // A tab, a header or a page clicked while the search waits for its pause takes what is typed, in one navigation.
  const typed = searchTerm(input);
  const go = (change: Partial<ProductListState>) =>
    show({ ...requested.current, query: typed, page: 1, ...change });

  function clearSearch() {
    setInput('');
    go({ query: '' });
    searchRef.current?.focus();
  }

  const feedback = useListFeedback();
  const failureText = useFailureText();
  const tActions = useTranslations('web.products.list.actions');
  const tDelete = useTranslations('web.products.list.delete');
  const selection = useSelection();
  const [deleting, setDeleting] = useState<ProductListRow | null>(null);
  const [working, setWorking] = useState(false);
  // One action at a time: a second click before the first answers does nothing.
  const workingRef = useRef(false);

  // A selection belongs to the rows shown: another page, filter or search starts without one.
  const shown = productListHref(state);
  useEffect(() => selection.clear(), [shown, selection.clear]);

  async function changeStatus(selected: readonly ProductListRow[], action: CatalogStatusAction) {
    if (workingRef.current) return;
    workingRef.current = true;
    setWorking(true);
    const result = await settle(
      changeStatusAction(
        selected.map(({ kind, id }) => ({ kind, id })),
        action,
      ),
    );
    workingRef.current = false;
    setWorking(false);
    if (!result.ok) return feedback.fail(result.failure);
    const failed = result.value;
    if (failed.length === 0) {
      selection.clear();
      return feedback.succeed(tActions('changed', { count: selected.length }));
    }
    const [first] = failed;
    feedback.report(
      tActions('partial', {
        done: selected.length - failed.length,
        failed: failed.length,
        reason: first ? failureText(first.failure) : '',
      }),
    );
  }

  const handlers: RowHandlers = {
    onStatus: (row, action) => void changeStatus([row], action),
    onDuplicate: async (row) => {
      if (workingRef.current) return;
      workingRef.current = true;
      setWorking(true);
      const result = await settle(duplicateItemAction({ kind: row.kind, id: row.id }, row.title));
      workingRef.current = false;
      setWorking(false);
      if (!result.ok) return feedback.fail(result.failure);
      feedback.succeed(tActions('duplicated'));
      router.push(editorOf(row, result.value));
    },
    onCopyLink: async (row) => {
      const link = buyLink(origin, row);
      try {
        await navigator.clipboard.writeText(link);
        feedback.succeed(tActions('copied'));
      } catch {
        feedback.report(tActions('copyFailed', { link }));
      }
    },
    onDelete: setDeleting,
  };

  const selectedCount = selection.of(rows).length;
  const filtered = activeFilterCount(state) > 0;
  const pages = pageCount(total, PRODUCT_LIST_PAGE_SIZE);
  const range = pageRange(state.page, total, PRODUCT_LIST_PAGE_SIZE);
  const limitNotice = (['course', 'product'] as const).flatMap((kind) => {
    const reached = limits[kind];
    return reached ? [{ kind, ...reached }] : [];
  });
  return (
    <div
      className="flex flex-col gap-6"
      onClickCapture={(event) => {
        if ((event.target as Element).closest('a[href]')) clearTimeout(waiting.current);
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-baseline gap-3">
          <h1 className="text-2xl font-semibold">{t('title')}</h1>
          <span className="text-sm text-text-secondary tabular-nums">
            {t('count', { count: counts.all })}
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          {typeTotal > 0 ? (
            <Button variant="outline" asChild>
              <a href={`${PRODUCTS_PATH}/csv?${viewQuery(state)}`} download>
                <Download aria-hidden="true" />
                {t('exportCsv')}
              </a>
            </Button>
          ) : null}
          <NewMenu label={t('new')} limits={limits} />
        </div>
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
            {t(`types.${type}`)}
            {/* Read as "Kursy (3)"; the chip shows only a count above zero. */}
            <span className="sr-only"> ({counts[type]})</span>
            {counts[type] > 0 ? (
              <span
                aria-hidden="true"
                className="ml-1.5 rounded-full bg-surface-muted px-1.5 py-0.5 text-xs tabular-nums"
              >
                {counts[type]}
              </span>
            ) : null}
          </button>
        ))}
      </div>
      {limitNotice.map(({ kind, used, limit }) => (
        <Alert key={kind} tone="info">
          <strong>{t('limit')}</strong>{' '}
          {t(kind === 'course' ? 'limitCourses' : 'limitProducts', { used, limit })}
        </Alert>
      ))}
      {feedback.problem ? (
        <Alert tone="error" className="flex items-start justify-between gap-3">
          <span>{feedback.problem}</span>
          <Button variant="ghost" size="sm" onClick={feedback.dismiss}>
            {t('views.close')}
          </Button>
        </Alert>
      ) : null}
      {state.archived ? (
        <Alert tone="info">
          <strong>{t('archivedTitle')}.</strong> {t('archivedHint')}
        </Alert>
      ) : null}
      {typeTotal === 0 && !state.archived ? (
        <EmptyList type={state.type} limits={limits} />
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <div role="search" className="relative max-w-md min-w-60 flex-1">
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
            <SavedViews
              views={views}
              current={viewQuery({ ...state, query: typed })}
              feedback={feedback}
            />
          </div>
          <FilterBar state={state} onChange={(change) => go(change)} />
          {rows.length === 0 ? (
            <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border-strong p-8 text-center">
              {state.archived && !filtered && !state.query ? (
                <>
                  <Archive className="size-6 text-text-secondary" aria-hidden="true" />
                  <strong className="font-semibold">{t('emptyArchive')}</strong>
                </>
              ) : state.query ? (
                <>
                  <strong className="font-semibold">
                    {t('noResults', { query: state.query })}
                  </strong>
                  <span className="text-text-secondary">{t('noResultsHint')}</span>
                  <Button variant="outline" size="sm" onClick={clearSearch}>
                    {t('clearSearch')}
                  </Button>
                </>
              ) : (
                <>
                  <strong className="font-semibold">{t('noFiltered')}</strong>
                  <span className="text-text-secondary">{t('noFilteredHint')}</span>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      go({ status: null, price: null, onSale: false, archived: false })
                    }
                  >
                    {t('filters.clear')}
                  </Button>
                </>
              )}
            </div>
          ) : (
            <>
              <div className="hidden md:block">
                <ProductTable
                  rows={rows}
                  sort={state}
                  onSort={(column: CatalogListSort) => go(nextSort(state, column))}
                  busy={pending}
                  timeZone={timeZone}
                  selection={selection}
                  origin={origin}
                  mediaBase={mediaBase}
                  handlers={handlers}
                />
              </div>
              <div className="md:hidden">
                <ProductCards
                  rows={rows}
                  busy={pending}
                  selection={selection}
                  origin={origin}
                  mediaBase={mediaBase}
                  handlers={handlers}
                />
              </div>
            </>
          )}
          {rows.length > 0 ? (
            <Pagination
              page={state.page}
              pages={pages}
              range={range}
              onPage={(page) => go({ page })}
            />
          ) : null}
          <BulkBar
            selected={selection.of(rows)}
            archived={state.archived}
            busy={working}
            csvHref={`${PRODUCTS_PATH}/csv?${viewQuery(state)}`}
            onAction={(action) => void changeStatus(selection.of(rows), action)}
            onClear={selection.clear}
          />
        </div>
      )}
      {/* Always mounted, so screen readers announce each change of their text. */}
      <p role="status" className="sr-only">
        {pending
          ? t('loading')
          : rows.length === 0
            ? t('noResults', { query: state.query })
            : t('pagination.range', range)}
      </p>
      <p role="status" className="sr-only">
        {selectedCount > 0 ? t('select.selected', { count: selectedCount }) : ''}
      </p>
      <DeleteDialog
        row={deleting}
        onClose={() => setDeleting(null)}
        onDeleted={(row) => {
          setDeleting(null);
          feedback.succeed(tDelete('deleted', { title: row.title }));
        }}
        onArchive={(row) => void changeStatus([row], 'archive')}
      />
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
  meetings: 'meetings',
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

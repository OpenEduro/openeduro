'use client';

import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { useId, useRef, type ReactNode } from 'react';
import { Button } from './button';
import { Input } from './input';
import { Skeleton } from './skeleton';

export interface DataListLabels {
  search: string;
  previous: string;
  next: string;
  page: (current: number, total: number) => string;
  loading: string;
  noResults: string;
  retry: string;
}

export interface DataListProps<T> {
  labels: DataListLabels;
  state: 'ready' | 'loading' | 'error';
  query: string;
  onQueryChange: (query: string) => void;
  page: number;
  pageCount: number;
  onPageChange: (page: number) => void;
  items: readonly T[];
  getKey: (item: T) => string;
  renderItem: (item: T) => ReactNode;
  /** Shown when there is no data at all (not just no search results). */
  empty: ReactNode;
  /** Items before searching; 0 shows `empty`. */
  totalCount: number;
  /** What the list shows when a search finds nothing (e.g. a hint and a button to clear it); `labels.noResults` by default. */
  noResults?: ReactNode;
  error?: ReactNode;
  onRetry?: () => void;
  /** A plan-limit notice above the list (Cloud only; filled through an extension slot). */
  notice?: ReactNode;
  toolbar?: ReactNode;
}

const SKELETON_ROWS = 5;

/** What the always-present status region reads out: loading, no results or the current page. */
function statusText<T>({ labels, state, items, page, pageCount }: DataListProps<T>): string {
  if (state === 'loading') return labels.loading;
  if (state === 'error') return '';
  if (items.length === 0) return labels.noResults;
  return pageCount > 1 ? labels.page(page, pageCount) : '';
}

/** Full-width list with search, pagination and the empty, loading, error, no-results and limit states (D-024). */
export function DataList<T>(props: DataListProps<T>) {
  const { labels, state, query, page, pageCount, items } = props;
  const searchId = useId();
  const searchRef = useRef<HTMLInputElement>(null);
  if (state === 'ready' && props.totalCount === 0 && query === '') return <>{props.empty}</>;
  return (
    <div className="flex flex-col gap-4">
      {props.notice}
      <div className="flex flex-wrap items-center gap-3">
        <div role="search" className="relative min-w-60 flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <label htmlFor={searchId} className="sr-only">
            {labels.search}
          </label>
          <Input
            ref={searchRef}
            id={searchId}
            type="search"
            placeholder={labels.search}
            value={query}
            onChange={(e) => props.onQueryChange(e.target.value)}
            className="pl-9"
          />
        </div>
        {props.toolbar}
      </div>
      {state === 'error' ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-md bg-danger-background p-4 text-sm text-danger-foreground"
        >
          {props.error}
          {props.onRetry ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                // The retry button disappears with the error; keep focus in the list's controls.
                searchRef.current?.focus();
                props.onRetry?.();
              }}
            >
              {labels.retry}
            </Button>
          ) : null}
        </div>
      ) : (
        <ul
          aria-busy={state === 'loading'}
          className="divide-y divide-border rounded-lg border border-border bg-surface"
        >
          {state === 'loading' ? (
            Array.from({ length: SKELETON_ROWS }, (_, i) => (
              <li key={i} aria-hidden="true" className="p-4">
                <Skeleton className="h-5 w-2/3" />
              </li>
            ))
          ) : items.length === 0 ? (
            <li className="p-6 text-center text-sm text-text-secondary">
              {props.noResults ?? labels.noResults}
            </li>
          ) : (
            items.map((item) => (
              <li key={props.getKey(item)} className="p-4">
                {props.renderItem(item)}
              </li>
            ))
          )}
        </ul>
      )}
      <p role="status" className="sr-only">
        {statusText(props)}
      </p>
      {state === 'ready' && pageCount > 1 ? (
        <div className="flex items-center justify-end gap-2 text-sm text-text-secondary">
          <span>{labels.page(page, pageCount)}</span>
          <Button
            variant="outline"
            size="icon"
            aria-label={labels.previous}
            disabled={page <= 1}
            onClick={() => props.onPageChange(page - 1)}
          >
            <ChevronLeft aria-hidden="true" />
          </Button>
          <Button
            variant="outline"
            size="icon"
            aria-label={labels.next}
            disabled={page >= pageCount}
            onClick={() => props.onPageChange(page + 1)}
          >
            <ChevronRight aria-hidden="true" />
          </Button>
        </div>
      ) : null}
    </div>
  );
}

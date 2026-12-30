'use client';

import type { PageStatus } from '@openeduro/pages/rules';
import { Alert, Badge, Button, DataList, EmptyState, Link, type BadgeProps } from '@openeduro/ui';
import { FileText, Settings, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, useTransition } from 'react';
import { pageCount, searchTerm } from '../../../../../lib/course-forms';
import { PAGE_LIST_PAGE_SIZE } from '../../../../../lib/page-forms';
import { BRAND_SETTINGS_PATH } from '../../../../../lib/settings-paths';
import { DeletePageDialog, PageFormDialog, type ItemOption } from './page-dialogs';

/** The pause after typing before the list is searched on the server. */
const SEARCH_DELAY_MS = 300;

export interface PageRow {
  id: string;
  name: string;
  path: string;
  status: PageStatus;
  /** The course or product it sells (`itemValue`); empty for none. */
  item: string;
}

const VARIANTS: Record<PageStatus, NonNullable<BadgeProps['variant']>> = {
  draft: 'warning',
  published: 'success',
  changed: 'info',
};

export const builderPath = (id: string) => `/admin/pages/${id}/edit`;

/**
 * The list of mockup `PagesList`: search and pages live in the address (`?q=…&page=…`) and the server answers. "Nowa
 * strona" opens a dialog; each row opens the builder, and has its settings and deletion.
 */
export function PageList({
  pages,
  items,
  total,
  pageTotal,
  page,
  query,
  canManage,
  limit,
}: {
  pages: readonly PageRow[];
  /** What a page can sell. */
  items: readonly ItemOption[];
  /** Pages found by the search. */
  total: number;
  /** All the platform's pages; none shows the empty state. */
  pageTotal: number;
  page: number;
  query: string;
  /** Owners and admins choose the pages' theme, in the brand settings. */
  canManage: boolean;
  limit: { used: number; limit: number } | null;
}) {
  const t = useTranslations('web.pages');
  const router = useRouter();
  const pathname = usePathname();
  const [input, setInput] = useState(query);
  const [pending, startTransition] = useTransition();
  const sent = useRef(query);
  const listRef = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  // Back and forward change the address, not the field: follow them, but never undo what is being typed.
  useEffect(() => {
    if (query === sent.current) return;
    sent.current = query;
    setInput(query);
  }, [query]);

  const show = useCallback(
    (term: string, nextPage: number) => {
      sent.current = term;
      const params = new URLSearchParams();
      if (term) params.set('q', term);
      if (nextPage > 1) params.set('page', String(nextPage));
      const search = params.toString();
      startTransition(() => {
        router.replace(search ? `${pathname}?${search}` : pathname, { scroll: false });
      });
    },
    [router, pathname],
  );

  useEffect(() => {
    const term = searchTerm(input);
    if (term === sent.current) return;
    const timer = setTimeout(() => show(term, 1), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [input, show]);

  function clearSearch() {
    setInput('');
    show('', 1);
    listRef.current?.querySelector<HTMLInputElement>('input[type="search"]')?.focus();
  }

  // At a hosted edition's limit the create buttons are real, disabled buttons.
  const create = (label: string) =>
    limit ? (
      <Button disabled>{label}</Button>
    ) : (
      <PageFormDialog items={items} trigger={<Button>{label}</Button>} />
    );
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h1 ref={heading} tabIndex={-1} className="text-2xl font-semibold outline-none">
          {t('title')}
        </h1>
        <div className="flex flex-wrap gap-2">
          {canManage ? (
            <Button asChild variant="outline">
              <Link href={`${BRAND_SETTINGS_PATH}#theme`}>{t('theme')}</Link>
            </Button>
          ) : null}
          {create(t('newPage'))}
        </div>
      </div>
      <div ref={listRef}>
        <DataList
          labels={{
            search: t('list.search'),
            previous: t('list.previous'),
            next: t('list.next'),
            page: (current, pages) => t('list.page', { current, total: pages }),
            loading: t('list.loading'),
            noResults: t('list.noResults', { query }),
            retry: t('list.retry'),
          }}
          state={pending ? 'loading' : 'ready'}
          query={input}
          onQueryChange={setInput}
          page={page}
          pageCount={pageCount(total, PAGE_LIST_PAGE_SIZE)}
          onPageChange={(next) => show(query, next)}
          items={pages}
          getKey={(row) => row.id}
          renderItem={(row) => <Row row={row} items={items} fallbackFocus={heading} />}
          totalCount={pageTotal}
          empty={
            <EmptyState
              icon={<FileText />}
              title={t('list.empty')}
              description={t('list.emptyDescription')}
              action={create(t('list.create'))}
            />
          }
          noResults={
            <div className="flex flex-col items-center gap-2">
              <strong className="text-text-primary">{t('list.noResults', { query })}</strong>
              <span>{t('list.noResultsHint')}</span>
              <Button variant="outline" size="sm" onClick={clearSearch}>
                {t('list.clearSearch')}
              </Button>
            </div>
          }
          notice={
            limit ? (
              <Alert tone="info">
                <strong>{t('list.limit')}</strong> {t('list.limitDescription', limit)}
              </Alert>
            ) : undefined
          }
        />
      </div>
    </div>
  );
}

function Row({
  row,
  items,
  fallbackFocus,
}: {
  row: PageRow;
  items: readonly ItemOption[];
  fallbackFocus: React.RefObject<HTMLElement | null>;
}) {
  const t = useTranslations('web.pages');
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      <div className="flex min-w-0 flex-1 flex-col">
        <Link
          href={builderPath(row.id)}
          className="truncate rounded-sm font-medium text-text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {row.name}
        </Link>
        <span className="truncate font-mono text-xs text-text-secondary">{row.path}</span>
      </div>
      <Badge variant={VARIANTS[row.status]}>{t(`status.${row.status}`)}</Badge>
      <div className="flex gap-1">
        <PageFormDialog
          page={row}
          items={items}
          trigger={
            <Button variant="ghost" size="icon" aria-label={t('settings.open', { name: row.name })}>
              <Settings aria-hidden="true" />
            </Button>
          }
        />
        <DeletePageDialog
          page={row}
          fallbackFocus={fallbackFocus}
          trigger={
            <Button variant="ghost" size="icon" aria-label={t('delete.open', { name: row.name })}>
              <Trash2 aria-hidden="true" />
            </Button>
          }
        />
      </div>
    </div>
  );
}

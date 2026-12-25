'use client';

import { Badge, Button, cn, DataList, EmptyState, Link } from '@openeduro/ui';
import { Download, Upload, UserPlus, Users } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, useTransition } from 'react';
import { pageCount, searchTerm } from '../../../../../lib/course-forms';
import {
  PEOPLE_PAGE_SIZE,
  PEOPLE_PATH,
  PEOPLE_TABS,
  peopleCsvHref,
  peopleListHref,
  type AccessOption,
  type PeopleListState,
} from '../../../../../lib/people';
import { formatMoney } from '../../../../../lib/price-forms';
import { AddStudentDialog } from './add-student-dialog';
import { useSeenLabel } from './seen';

/** The pause after typing before the list is searched on the server. */
const SEARCH_DELAY_MS = 300;

const focusRing =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

/** A student as the list shows them; dates as ISO strings. */
export interface StudentRow {
  userId: string;
  name: string;
  email: string;
  joinedAt: string;
  items: number;
  spent: readonly { currency: string; amount: number }[];
  tags: readonly string[];
  lastSeen: string | null;
  active: boolean;
}

/**
 * The list of mockup Students: the tabs, the search and the page live in the address and the server answers. Each
 * student opens their page; "Eksport CSV" downloads the tab and the search shown.
 */
export function StudentList({
  rows,
  total,
  counts,
  state,
  options,
  now,
  timeZone,
}: {
  rows: readonly StudentRow[];
  /** Students the tab and the search find. */
  total: number;
  counts: { all: number; active: number };
  state: PeopleListState;
  /** What "Dodaj kursanta" can give access to. */
  options: readonly AccessOption[];
  now: string;
  timeZone: string;
}) {
  const t = useTranslations('web.people');
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const addRef = useRef<HTMLButtonElement>(null);
  const [input, setInput] = useState(state.query);
  const [pending, startTransition] = useTransition();
  const sent = useRef(state.query);
  // The list last asked for: a tab, a search or a page asked before the address answered builds on it.
  const [requested, setRequested] = useState(state);
  const wanted = useRef(state);
  const listRef = useRef<HTMLDivElement>(null);
  const seen = useSeenLabel(now, timeZone);

  useEffect(() => {
    if (pending) return;
    wanted.current = state;
    setRequested(state);
  }, [state, pending]);

  // Back and forward change the address, not the field: follow them, but never undo what is being typed.
  useEffect(() => {
    if (pending || state.query === sent.current) return;
    sent.current = state.query;
    setInput(state.query);
  }, [state.query, pending]);

  const show = useCallback(
    (next: PeopleListState) => {
      sent.current = next.query;
      wanted.current = next;
      setRequested(next);
      startTransition(() => {
        router.replace(peopleListHref(next), { scroll: false });
      });
    },
    [router],
  );

  useEffect(() => {
    const term = searchTerm(input);
    if (term === sent.current) return;
    const timer = setTimeout(
      () => show({ ...wanted.current, query: term, page: 1 }),
      SEARCH_DELAY_MS,
    );
    return () => clearTimeout(timer);
  }, [input, show]);

  function clearSearch() {
    setInput('');
    show({ ...wanted.current, query: '', page: 1 });
    listRef.current?.querySelector<HTMLInputElement>('input[type="search"]')?.focus();
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold">{t('title')}</h1>
          <p className="text-text-secondary tabular-nums">
            {t('summary', { total: counts.all, active: counts.active })}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline">
            <Link href={`${PEOPLE_PATH}/import`}>
              <Upload aria-hidden="true" />
              {t('import')}
            </Link>
          </Button>
          {counts.all > 0 ? (
            <Button asChild variant="outline">
              <a href={peopleCsvHref(requested)} download>
                <Download aria-hidden="true" />
                {t('export')}
              </a>
            </Button>
          ) : null}
          <Button ref={addRef} onClick={() => setAdding(true)}>
            <UserPlus aria-hidden="true" />
            {t('add')}
          </Button>
        </div>
      </div>
      {counts.all > 0 ? (
        <div
          role="group"
          aria-label={t('tabs.label')}
          className="flex flex-wrap gap-1 border-b border-border"
        >
          {PEOPLE_TABS.map((tab) => (
            <button
              key={tab}
              type="button"
              aria-pressed={requested.tab === tab}
              onClick={() => show({ tab, query: searchTerm(input), page: 1 })}
              className={cn(
                '-mb-px border-b-2 px-4 py-2 text-sm font-medium',
                focusRing,
                requested.tab === tab
                  ? 'border-primary text-primary'
                  : 'border-transparent text-text-secondary hover:text-text-primary',
              )}
            >
              {t(`tabs.${tab}`)}
            </button>
          ))}
        </div>
      ) : null}
      <div ref={listRef}>
        <DataList
          labels={{
            search: t('list.search'),
            previous: t('list.previous'),
            next: t('list.next'),
            page: (current, pages) => t('list.page', { current, total: pages }),
            loading: t('list.loading'),
            noResults: state.query
              ? t('list.noResults', { query: state.query })
              : t('list.noneInTab'),
            retry: t('list.retry'),
          }}
          state={pending ? 'loading' : 'ready'}
          query={input}
          onQueryChange={setInput}
          page={state.page}
          pageCount={pageCount(total, PEOPLE_PAGE_SIZE)}
          onPageChange={(page) => show({ ...wanted.current, query: searchTerm(input), page })}
          items={rows}
          getKey={(row) => row.userId}
          renderItem={(row) => <Row row={row} seen={seen(row.lastSeen)} />}
          totalCount={counts.all}
          empty={
            <EmptyState
              icon={<Users />}
              title={t('list.empty')}
              description={t('list.emptyDescription')}
              action={
                <Button variant="outline" onClick={() => setAdding(true)}>
                  {t('add')}
                </Button>
              }
            />
          }
          noResults={
            state.query ? (
              <div className="flex flex-col items-center gap-2">
                <strong className="text-text-primary">
                  {t('list.noResults', { query: state.query })}
                </strong>
                <span>{t('list.noResultsHint')}</span>
                <Button variant="outline" size="sm" onClick={clearSearch}>
                  {t('list.clearSearch')}
                </Button>
              </div>
            ) : (
              t('list.noneInTab')
            )
          }
        />
      </div>
      <AddStudentDialog
        open={adding}
        onOpenChange={setAdding}
        options={options}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          addRef.current?.focus();
        }}
      />
    </div>
  );
}

function Row({ row, seen }: { row: StudentRow; seen: string }) {
  const t = useTranslations('web.people');
  const locale = useLocale();
  const spent = row.spent.map((each) => formatMoney(each.amount, each.currency, locale));
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
      <div className="flex min-w-0 flex-1 basis-40 flex-col lg:max-w-72">
        <Link
          href={`${PEOPLE_PATH}/${row.userId}`}
          className={cn('truncate font-semibold text-primary hover:underline', focusRing)}
        >
          {row.name}
        </Link>
        <span className="truncate text-xs text-text-secondary">{row.email}</span>
      </div>
      <dl className="order-last grid w-full min-w-0 grid-cols-2 gap-x-6 gap-y-2 text-sm lg:order-none lg:w-auto lg:flex-1 lg:grid-cols-[5rem_minmax(0,1fr)_minmax(0,1fr)_6rem]">
        <div className="flex flex-col">
          <dt className="text-xs text-text-secondary">{t('columns.items')}</dt>
          <dd className="tabular-nums">{row.items}</dd>
        </div>
        <div className="flex min-w-0 flex-col">
          <dt className="text-xs text-text-secondary">{t('columns.spent')}</dt>
          <dd className="tabular-nums">{spent.length > 0 ? spent.join(' + ') : t('none')}</dd>
        </div>
        <div className="flex min-w-0 flex-col">
          <dt className="text-xs text-text-secondary">{t('columns.tags')}</dt>
          <dd className="break-words">{row.tags.length > 0 ? row.tags.join(', ') : t('none')}</dd>
        </div>
        <div className="flex flex-col">
          <dt className="text-xs text-text-secondary">{t('columns.lastSeen')}</dt>
          <dd className="tabular-nums">{seen}</dd>
        </div>
      </dl>
      <div className="flex justify-end lg:w-24">
        <Badge variant={row.active ? 'success' : 'warning'}>
          {t(row.active ? 'status.active' : 'status.inactive')}
        </Badge>
      </div>
    </div>
  );
}

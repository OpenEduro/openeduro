'use client';

import type { Currency, PlanState } from '@openeduro/payments/rules';
import { PLAN_TAB_NAMES } from '@openeduro/payments/rules';
import { Badge, Button, cn, DataList, EmptyState, Link } from '@openeduro/ui';
import { CalendarClock } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, useTransition } from 'react';
import { pageCount, searchTerm } from '../../../../../lib/course-forms';
import { ORDERS_PATH } from '../../../../../lib/order-forms';
import { PEOPLE_PATH } from '../../../../../lib/people';
import { PLAN_BADGES, planListHref, type PlanListState } from '../../../../../lib/plan-forms';
import { formatMoney } from '../../../../../lib/price-forms';
import { CancelPlanDialog } from './cancel-plan-dialog';

/** The pause after typing before the list is searched on the server. */
const SEARCH_DELAY_MS = 300;

const focusRing =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

/** An installment plan as the list shows it. */
export interface PlanRow {
  orderId: string;
  number: number;
  buyer: { userId: string; name: string; email: string };
  /** The items' titles, in the cart's order. */
  items: string[];
  /** Each installment, in minor units. */
  monthly: number;
  currency: string;
  paid: number;
  count: number;
  /** When the next installment is due (ISO); null when none is to come. */
  nextAt: string | null;
  state: PlanState;
  cancelable: boolean;
}

/**
 * The list of mockup Subscriptions, installment plans only (ADR 0039): the tabs, the search and the page live in the
 * address and the server answers. A running plan can be cancelled from its row.
 */
export function PlanList({
  rows,
  total,
  summary,
  state,
  timeZone,
  pageSize,
}: {
  rows: readonly PlanRow[];
  /** Plans of the tab found by the search. */
  total: number;
  summary: {
    total: number;
    running: number;
    overdue: number;
    monthly: readonly { currency: Currency; amount: number }[];
  };
  state: PlanListState;
  timeZone: string;
  pageSize: number;
}) {
  const t = useTranslations('web.installments');
  const locale = useLocale();
  const router = useRouter();
  const [input, setInput] = useState(state.query);
  const [pending, startTransition] = useTransition();
  const sent = useRef(state.query);
  // The list last asked for: a tab, a search or a page asked before the address answered builds on it.
  const [requested, setRequested] = useState(state);
  const wanted = useRef(state);
  const listRef = useRef<HTMLDivElement>(null);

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
    (next: PlanListState) => {
      sent.current = next.query;
      wanted.current = next;
      setRequested(next);
      startTransition(() => {
        router.replace(planListHref(next), { scroll: false });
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

  const monthly = summary.monthly
    .map((each) => formatMoney(each.amount, each.currency, locale))
    .join(' + ');

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        <p className="text-text-secondary tabular-nums">
          {summary.running > 0
            ? t('summary', { monthly, count: summary.running })
            : t('summaryNone')}
        </p>
      </div>
      {summary.total > 0 ? (
        <div
          role="group"
          aria-label={t('tabs.label')}
          className="flex flex-wrap gap-1 border-b border-border"
        >
          {PLAN_TAB_NAMES.map((tab) => (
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
              {tab === 'overdue' && summary.overdue > 0 ? ` (${summary.overdue})` : null}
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
          pageCount={pageCount(total, pageSize)}
          onPageChange={(page) => show({ ...wanted.current, query: searchTerm(input), page })}
          items={rows}
          getKey={(row) => row.orderId}
          renderItem={(row) => <Row row={row} timeZone={timeZone} />}
          totalCount={summary.total}
          empty={
            <EmptyState
              icon={<CalendarClock />}
              title={t('list.empty')}
              description={t('list.emptyDescription')}
              action={
                <Button asChild variant="outline">
                  <Link href="/admin/products">{t('list.emptyAction')}</Link>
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
    </div>
  );
}

function Row({ row, timeZone }: { row: PlanRow; timeZone: string }) {
  const t = useTranslations('web.installments');
  const locale = useLocale();
  const [first = '', ...rest] = row.items;
  const next = row.nextAt
    ? new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone }).format(
        new Date(row.nextAt),
      )
    : t('none');
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
      <div className="flex min-w-40 flex-1 flex-col">
        <Link
          href={`${PEOPLE_PATH}/${row.buyer.userId}`}
          className={cn('truncate font-semibold text-primary hover:underline', focusRing)}
        >
          {row.buyer.name}
        </Link>
        <span className="truncate text-xs text-text-secondary">{row.buyer.email}</span>
      </div>
      <dl className="order-last grid w-full min-w-0 grid-cols-2 gap-x-6 gap-y-2 text-sm lg:order-none lg:w-auto lg:flex-[3] lg:grid-cols-[minmax(0,1fr)_7rem_6rem_8rem]">
        <div className="flex min-w-0 flex-col">
          <dt className="text-xs text-text-secondary">{t('columns.items')}</dt>
          <dd className="truncate">
            {rest.length > 0 ? t('moreItems', { title: first, count: rest.length }) : first}
          </dd>
          <dd>
            <Link
              href={`${ORDERS_PATH}/${row.orderId}`}
              className={cn('text-xs text-primary tabular-nums hover:underline', focusRing)}
            >
              {t('order', { number: row.number })}
            </Link>
          </dd>
        </div>
        <div className="flex flex-col">
          <dt className="text-xs text-text-secondary">{t('columns.amount')}</dt>
          <dd className="tabular-nums">
            {t('monthly', { amount: formatMoney(row.monthly, row.currency, locale) })}
          </dd>
        </div>
        <div className="flex flex-col">
          <dt className="text-xs text-text-secondary">{t('columns.paid')}</dt>
          <dd className="tabular-nums">{t('progress', { paid: row.paid, count: row.count })}</dd>
        </div>
        <div className="flex flex-col">
          <dt className="text-xs text-text-secondary">{t('columns.next')}</dt>
          <dd className="tabular-nums">{next}</dd>
        </div>
      </dl>
      <div className="flex items-center gap-3 lg:w-60 lg:justify-between">
        <Badge variant={PLAN_BADGES[row.state]}>{t(`state.${row.state}`)}</Badge>
        {row.cancelable ? <CancelPlanDialog row={row} /> : null}
      </div>
    </div>
  );
}

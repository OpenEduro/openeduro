'use client';

import type { Currency, OrderStatus } from '@openeduro/payments/rules';
import { Badge, Button, cn, DataList, EmptyState, Link } from '@openeduro/ui';
import { Download, ShoppingBag } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, useTransition } from 'react';
import { pageCount, searchTerm } from '../../../../../lib/course-forms';
import {
  ORDERS_PATH,
  STATUS_BADGES,
  methodKey,
  orderListHref,
  ordersCsvHref,
  type OrderListState,
} from '../../../../../lib/order-forms';
import { formatMoney } from '../../../../../lib/price-forms';

/** The pause after typing before the list is searched on the server. */
const SEARCH_DELAY_MS = 300;
const TABS = ['all', 'paid', 'pending', 'failed', 'refunded'] as const;

const focusRing =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

/** An order as the list shows it. */
export interface OrderRow {
  id: string;
  number: number;
  buyer: { name: string; email: string };
  /** The items' titles, in the cart's order. */
  items: string[];
  total: number;
  refunded: number;
  currency: string;
  method: string | null;
  status: OrderStatus;
  /** When it was paid, or placed when unpaid (ISO). */
  date: string;
}

/** The method as the panel names it: "Karta", "BLIK", "Przelewy24", Stripe's own name for others, "—" when unknown. */
export function useMethodLabel(): (method: string | null) => string {
  const t = useTranslations('web.orders.methods');
  return (method) => {
    const key = methodKey(method);
    return key === 'other' ? (method ?? '') : t(key);
  };
}

/**
 * The list of mockup Orders: the status tabs, the search and the page live in the address and the server answers.
 * Each order opens its detail; "Eksport CSV" downloads the tab and the search shown.
 */
export function OrderList({
  rows,
  total,
  orderTotal,
  state,
  revenue,
  currency,
  timeZone,
  pageSize,
}: {
  rows: readonly OrderRow[];
  /** Orders of the tab found by the search. */
  total: number;
  /** All the platform's orders but abandoned checkouts; none shows the empty state. */
  orderTotal: number;
  state: OrderListState;
  /** The last 30 days' payments less refunds, per currency. */
  revenue: readonly { currency: Currency; amount: number }[];
  /** The platform's currency, for the fee of 0. */
  currency: string;
  timeZone: string;
  pageSize: number;
}) {
  const t = useTranslations('web.orders');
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
    (next: OrderListState) => {
      sent.current = next.query;
      wanted.current = next;
      setRequested(next);
      startTransition(() => {
        router.replace(orderListHref(next), { scroll: false });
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

  const fee = formatMoney(0, currency, locale);
  const summary =
    revenue.length > 0
      ? t('summary', {
          revenue: revenue
            .map((each) => formatMoney(each.amount, each.currency, locale))
            .join(' + '),
          fee,
        })
      : t('summaryNone', { fee });

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold">{t('title')}</h1>
          <p className="text-text-secondary tabular-nums">{summary}</p>
        </div>
        {orderTotal > 0 ? (
          <Button asChild variant="outline">
            <a href={ordersCsvHref(requested)} download>
              <Download aria-hidden="true" />
              {t('export')}
            </a>
          </Button>
        ) : null}
      </div>
      {orderTotal > 0 ? (
        <div
          role="group"
          aria-label={t('tabs.label')}
          className="flex flex-wrap gap-1 border-b border-border"
        >
          {TABS.map((tab) => (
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
          pageCount={pageCount(total, pageSize)}
          onPageChange={(page) => show({ ...wanted.current, query: searchTerm(input), page })}
          items={rows}
          getKey={(row) => row.id}
          renderItem={(row) => <Row row={row} timeZone={timeZone} />}
          totalCount={orderTotal}
          empty={
            <EmptyState
              icon={<ShoppingBag />}
              title={t('list.empty')}
              description={t('list.emptyDescription')}
              action={
                <Button asChild variant="outline">
                  <Link href="/admin/courses">{t('list.emptyAction')}</Link>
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

function Row({ row, timeZone }: { row: OrderRow; timeZone: string }) {
  const t = useTranslations('web.orders');
  const locale = useLocale();
  const method = useMethodLabel();
  const [first = '', ...rest] = row.items;
  const date = new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone,
  }).format(new Date(row.date));
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
      <div className="flex min-w-40 flex-1 flex-col sm:flex-none">
        <Link
          href={`${ORDERS_PATH}/${row.id}`}
          aria-label={t('list.open', { number: row.number })}
          className={cn('font-semibold text-primary tabular-nums hover:underline', focusRing)}
        >
          {t('number', { number: row.number })}
        </Link>
        <span className="text-xs text-text-secondary">{date}</span>
      </div>
      <dl className="order-last grid w-full min-w-0 grid-cols-2 gap-x-6 gap-y-2 text-sm sm:order-none sm:w-auto sm:flex-1 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_8rem_6rem]">
        <div className="flex min-w-0 flex-col">
          <dt className="text-xs text-text-secondary">{t('columns.buyer')}</dt>
          <dd className="truncate">{row.buyer.name}</dd>
          <dd className="truncate text-xs text-text-secondary">{row.buyer.email}</dd>
        </div>
        <div className="flex min-w-0 flex-col">
          <dt className="text-xs text-text-secondary">{t('columns.items')}</dt>
          <dd className="truncate">
            {rest.length > 0 ? t('moreItems', { title: first, count: rest.length }) : first}
          </dd>
        </div>
        <div className="flex flex-col">
          <dt className="text-xs text-text-secondary">{t('columns.amount')}</dt>
          <dd className="tabular-nums">{formatMoney(row.total, row.currency, locale)}</dd>
          {row.refunded > 0 && row.status === 'partially-refunded' ? (
            <dd className="text-xs text-text-secondary tabular-nums">
              {t('refundedPart', { amount: formatMoney(row.refunded, row.currency, locale) })}
            </dd>
          ) : null}
        </div>
        <div className="flex flex-col">
          <dt className="text-xs text-text-secondary">{t('columns.method')}</dt>
          <dd>{method(row.method)}</dd>
        </div>
      </dl>
      <Badge variant={STATUS_BADGES[row.status]}>{t(`status.${row.status}`)}</Badge>
    </div>
  );
}

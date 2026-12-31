'use client';

import type { AppliesTo, CouponStatus, DiscountKind, ItemKind } from '@openeduro/coupons/rules';
import { Badge, Button, cn, DataList, EmptyState, type BadgeProps } from '@openeduro/ui';
import { TicketPercent } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, useTransition, type RefObject } from 'react';
import { pageCount, searchTerm } from '../../../../../lib/course-forms';
import {
  COUPON_LIST_PAGE_SIZE,
  COUPON_LIST_TABS,
  couponListHref,
  discountLabel,
  type CouponListState,
} from '../../../../../lib/coupon-forms';
import { EndCouponDialog, NewCouponDialog } from './coupon-dialogs';

/** The pause after typing before the list is searched on the server. */
const SEARCH_DELAY_MS = 300;

const focusRing =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

export interface CouponItemOption {
  kind: ItemKind;
  refId: string;
  title: string;
}

/** A coupon as the list shows it: days in the platform's time zone. */
export interface CouponRow {
  id: string;
  code: string;
  kind: DiscountKind;
  value: number;
  currency: string | null;
  appliesTo: AppliesTo;
  items: { kind: ItemKind; refId: string }[];
  /** How many emails it is limited to; 0 for everyone. */
  emails: number;
  startsAt: string;
  endsAt: string | null;
  usesMax: number | null;
  uses: number;
  status: CouponStatus;
}

const VARIANTS: Record<CouponStatus, NonNullable<BadgeProps['variant']>> = {
  active: 'success',
  scheduled: 'info',
  expired: 'neutral',
};

/**
 * The list of mockup Coupons: the status tabs, the search and the page live in the address and the server answers.
 * "Nowy kupon" opens a dialog; a coupon still running has "Zakończ teraz".
 */
export function CouponList({
  rows,
  total,
  couponTotal,
  state,
  items,
  today,
  currency,
}: {
  rows: readonly CouponRow[];
  /** Coupons of the tab found by the search. */
  total: number;
  /** All the platform's coupons; none shows the empty state. */
  couponTotal: number;
  state: CouponListState;
  items: readonly CouponItemOption[];
  /** Today in the platform's time zone, the first day of a new coupon. */
  today: string;
  currency: string;
}) {
  const t = useTranslations('web.coupons');
  const router = useRouter();
  const [input, setInput] = useState(state.query);
  const [pending, startTransition] = useTransition();
  const sent = useRef(state.query);
  // The list last asked for: a tab, a search or a page asked before the address answered builds on it, never on the
  // older state the server rendered (a search typed right after a tab would bring the previous tab back).
  const [requested, setRequested] = useState(state);
  const wanted = useRef(state);
  const listRef = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [creating, setCreating] = useState(false);
  const newButton = useRef<HTMLButtonElement>(null);
  /** The button that opened the dialog, and whether it saved a coupon. */
  const opener = useRef<HTMLButtonElement>(null);
  const created = useRef(false);

  // Once the address has answered (or back and forward changed it), the list asked for is the one shown.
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
    (next: CouponListState) => {
      sent.current = next.query;
      wanted.current = next;
      setRequested(next);
      startTransition(() => {
        router.replace(couponListHref(next), { scroll: false });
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

  const create = (label: string, ref?: RefObject<HTMLButtonElement | null>) => (
    <Button
      ref={ref}
      aria-haspopup="dialog"
      onClick={(event) => {
        opener.current = event.currentTarget;
        created.current = false;
        setCreating(true);
      }}
    >
      {label}
    </Button>
  );
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 ref={heading} tabIndex={-1} className="text-2xl font-semibold outline-none">
            {t('title')}
          </h1>
          <p className="text-text-secondary">{t('description')}</p>
        </div>
        {couponTotal > 0 ? create(t('new'), newButton) : null}
      </div>
      <NewCouponDialog
        items={items}
        today={today}
        currency={currency}
        open={creating}
        onOpenChange={setCreating}
        onCreated={() => {
          created.current = true;
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          // The empty state's button goes once the first coupon is in the list: the heading stays.
          const back = !created.current && opener.current?.isConnected ? opener : newButton;
          (back.current ?? heading.current)?.focus();
        }}
      />
      {couponTotal > 0 ? (
        <div
          role="group"
          aria-label={t('tabs.label')}
          className="flex flex-wrap gap-1 border-b border-border"
        >
          {COUPON_LIST_TABS.map((tab) => (
            <button
              key={tab}
              type="button"
              aria-pressed={requested.status === tab}
              onClick={() => show({ status: tab, query: searchTerm(input), page: 1 })}
              className={cn(
                '-mb-px border-b-2 px-4 py-2 text-sm font-medium',
                focusRing,
                requested.status === tab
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
              : t(state.status === 'personal' ? 'list.nonePersonal' : 'list.noneInTab'),
            retry: t('list.retry'),
          }}
          state={pending ? 'loading' : 'ready'}
          query={input}
          onQueryChange={setInput}
          page={state.page}
          pageCount={pageCount(total, COUPON_LIST_PAGE_SIZE)}
          onPageChange={(page) => show({ ...wanted.current, query: searchTerm(input), page })}
          items={rows}
          getKey={(row) => row.id}
          renderItem={(row) => <Row row={row} items={items} fallbackFocus={heading} />}
          totalCount={couponTotal}
          empty={
            <EmptyState
              icon={<TicketPercent />}
              title={t('list.empty')}
              description={t('list.emptyDescription')}
              action={create(t('list.create'))}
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
              t(state.status === 'personal' ? 'list.nonePersonal' : 'list.noneInTab')
            )
          }
        />
      </div>
    </div>
  );
}

/** "Dotyczy" of a row: everything, all courses or products, or the chosen items' titles. */
function useScope(): (row: CouponRow, items: readonly CouponItemOption[]) => string {
  const t = useTranslations('web.coupons');
  return (row, items) => {
    if (row.appliesTo !== 'items') return t(`appliesTo.${row.appliesTo}`);
    const titles = row.items.map(
      (item) =>
        items.find((option) => option.kind === item.kind && option.refId === item.refId)?.title ??
        t('missingItem'),
    );
    return titles.join(', ');
  };
}

function Row({
  row,
  items,
  fallbackFocus,
}: {
  row: CouponRow;
  items: readonly CouponItemOption[];
  fallbackFocus: React.RefObject<HTMLElement | null>;
}) {
  const t = useTranslations('web.coupons');
  const locale = useLocale();
  const scope = useScope();
  const date = (day: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(
      new Date(`${day}T12:00:00Z`),
    );
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
      <div className="flex min-w-40 flex-col">
        <span className="font-mono font-semibold">{row.code}</span>
        <span className="text-xs text-text-secondary">
          {row.endsAt
            ? t('dates.range', { from: date(row.startsAt), to: date(row.endsAt) })
            : t('dates.from', { from: date(row.startsAt) })}
        </span>
      </div>
      <dl className="grid min-w-0 flex-1 grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-[6rem_1fr_7rem]">
        <div className="flex flex-col">
          <dt className="text-xs text-text-secondary">{t('columns.discount')}</dt>
          <dd className="tabular-nums">{discountLabel(row, locale)}</dd>
        </div>
        <div className="flex min-w-0 flex-col">
          <dt className="text-xs text-text-secondary">{t('columns.scope')}</dt>
          <dd className="truncate">
            {scope(row, items)}
            {row.emails > 0 ? (
              <span className="text-text-secondary">
                {' '}
                · {t('emailsOnly', { count: row.emails })}
              </span>
            ) : null}
          </dd>
        </div>
        <div className="flex flex-col">
          <dt className="text-xs text-text-secondary">{t('columns.uses')}</dt>
          <dd className="tabular-nums">
            {t('uses', { uses: row.uses, max: row.usesMax === null ? '—' : String(row.usesMax) })}
          </dd>
        </div>
      </dl>
      <Badge variant={VARIANTS[row.status]}>{t(`status.${row.status}`)}</Badge>
      {row.status === 'expired' ? (
        // Keeps the rows' columns in line.
        <span aria-hidden="true" className="w-28" />
      ) : (
        <EndCouponDialog
          coupon={row}
          fallbackFocus={fallbackFocus}
          trigger={
            <Button variant="outline" size="sm" aria-label={t('end.open', { code: row.code })}>
              {t('end.button')}
            </Button>
          }
        />
      )}
    </div>
  );
}

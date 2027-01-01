'use client';

import { BOOKING_TABS, type BookingTab } from '@openeduro/booking/rules';
import { Badge, Button, cn, DataList, Dialog, EmptyState, Link } from '@openeduro/ui';
import { CalendarClock } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useTransition,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  BOOKING_BADGES,
  BOOKING_LIST_PAGE_SIZE,
  bookingListHref,
  type BookingListState,
} from '../../../../../lib/booking-forms';
import { pageCount, searchTerm } from '../../../../../lib/course-forms';
import { ORDERS_PATH } from '../../../../../lib/order-forms';
import { PEOPLE_PATH } from '../../../../../lib/people';
import { ChangeBookingDialog } from '../../../change-booking';
import { bookingMovesAction, cancelBookingAction, moveBookingAction } from './actions';
import type { BookingRow } from './booking-row';

/** The pause after typing before the list is searched on the server. */
const SEARCH_DELAY_MS = 300;

const focusRing =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';
const ACTIONS = {
  moves: bookingMovesAction,
  move: moveBookingAction,
  cancel: cancelBookingAction,
};

/** The list of mockup Bookings: the tab, the search and the page live in the address and the server answers. */
export function BookingList({
  rows,
  total,
  counts,
  state,
  timeZone,
  setUp,
}: {
  rows: readonly BookingRow[];
  /** Meetings of the tab found by the search. */
  total: number;
  counts: Record<BookingTab, number>;
  state: BookingListState;
  timeZone: string;
  /** "Ustaw dostępność" while nothing can be booked. */
  setUp: ReactNode;
}) {
  const t = useTranslations('web.bookings');
  const router = useRouter();
  const [input, setInput] = useState(state.query);
  const [pending, startTransition] = useTransition();
  const sent = useRef(state.query);
  // The list last asked for, which a tab, a search or a page asked before the address answered builds on.
  const [requested, setRequested] = useState(state);
  const wanted = useRef(state);
  const listRef = useRef<HTMLDivElement>(null);
  const all = counts.upcoming + counts.past + counts.canceled;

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
    (next: BookingListState) => {
      sent.current = next.query;
      wanted.current = next;
      setRequested(next);
      startTransition(() => {
        router.replace(bookingListHref(next), { scroll: false });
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
    <div className="flex flex-col gap-4">
      {all > 0 ? (
        <div role="group" aria-label={t('tabs.label')} className="flex flex-wrap gap-2">
          {BOOKING_TABS.map((tab) => (
            <button
              key={tab}
              type="button"
              aria-pressed={requested.tab === tab}
              onClick={() => show({ tab, query: searchTerm(input), page: 1 })}
              className={cn(
                'h-9 rounded-full border px-4 text-sm font-medium',
                focusRing,
                requested.tab === tab
                  ? 'border-primary bg-accent text-accent-foreground'
                  : 'border-control-border bg-surface text-text-secondary hover:bg-surface-muted',
              )}
            >
              {t(`tabs.${tab}`, { count: counts[tab] })}
            </button>
          ))}
        </div>
      ) : null}
      <div
        ref={listRef}
        tabIndex={-1}
        aria-label={t('title')}
        role="region"
        className="outline-none"
      >
        <DataList
          labels={{
            search: t('list.search'),
            previous: t('list.previous'),
            next: t('list.next'),
            page: (current, pages) => t('list.page', { current, total: pages }),
            loading: t('list.loading'),
            noResults: state.query
              ? t('list.noResults', { query: state.query })
              : t(`list.none.${state.tab}`),
            retry: t('list.retry'),
          }}
          state={pending ? 'loading' : 'ready'}
          query={input}
          onQueryChange={setInput}
          page={state.page}
          pageCount={pageCount(total, BOOKING_LIST_PAGE_SIZE)}
          onPageChange={(page) => show({ ...wanted.current, query: searchTerm(input), page })}
          items={rows}
          getKey={(row) => row.id}
          renderItem={(row) => <Row row={row} timeZone={timeZone} fallbackFocus={listRef} />}
          totalCount={all}
          empty={
            <EmptyState
              icon={<CalendarClock />}
              title={t('list.empty')}
              description={t(setUp ? 'list.emptyDescription' : 'list.emptyReady')}
              action={setUp}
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
              t(`list.none.${state.tab}`)
            )
          }
        />
      </div>
    </div>
  );
}

/** "Konsultacja 1:1 · 60 min", or "… · 2/3" of a package. */
function useWhat() {
  const t = useTranslations('web.bookings');
  return ({ type, minutes, position }: Pick<BookingRow, 'type' | 'minutes' | 'position'>) =>
    position
      ? t('what.package', { type, minutes, ...position })
      : t('what.single', { type, minutes });
}

function Row({
  row,
  timeZone,
  fallbackFocus,
}: {
  row: BookingRow;
  timeZone: string;
  fallbackFocus: RefObject<HTMLElement | null>;
}) {
  const t = useTranslations('web.bookings');
  const what = useWhat()(row);
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
      <dl className="grid min-w-0 flex-1 basis-80 gap-x-6 gap-y-1 text-sm sm:grid-cols-2 xl:grid-cols-[13rem_1fr_1fr_8rem]">
        <div className="flex flex-col">
          <dt className="text-xs text-text-secondary">{t('columns.when')}</dt>
          <dd className="font-semibold tabular-nums">{row.when}</dd>
        </div>
        <div className="flex min-w-0 flex-col">
          <dt className="text-xs text-text-secondary">{t('columns.client')}</dt>
          <dd className="truncate">
            {row.client.userId ? (
              <Link
                href={`${PEOPLE_PATH}/${row.client.userId}`}
                className={cn('rounded-sm font-medium text-primary hover:underline', focusRing)}
              >
                {row.client.name}
              </Link>
            ) : (
              row.client.name || t('noClient')
            )}
          </dd>
        </div>
        <div className="flex min-w-0 flex-col">
          <dt className="text-xs text-text-secondary">{t('columns.type')}</dt>
          <dd className="break-words">{what}</dd>
        </div>
        <div className="flex flex-col">
          <dt className="text-xs text-text-secondary">{t('columns.place')}</dt>
          <dd className="flex flex-col items-start gap-1">
            {t(`places.${row.place}`)}
            {row.linkMissing ? <Badge variant="warning">{t('badges.noLink')}</Badge> : null}
          </dd>
        </div>
      </dl>
      <Badge variant={BOOKING_BADGES[row.badge]}>{t(`badges.${row.badge}`)}</Badge>
      <div className="flex gap-2">
        <BookingDetails
          row={row}
          what={what}
          trigger={
            <Button
              variant="outline"
              size="sm"
              aria-label={t('details.open', {
                client: row.client.name || t('noClient'),
                when: row.when,
              })}
            >
              {t('details.button')}
            </Button>
          }
        />
        {row.changeable ? (
          <ChangeBookingDialog
            booking={{ id: row.id, when: row.when, what: `${what} · ${row.client.name}` }}
            canMove
            terms={{
              move: t('terms.move'),
              cancel: t(row.position ? 'terms.package' : row.orderId ? 'terms.paid' : 'terms.free'),
            }}
            timeZone={timeZone}
            actions={ACTIONS}
            fallbackFocus={fallbackFocus}
            trigger={
              <Button
                variant="outline"
                size="sm"
                aria-label={t('change.open', {
                  client: row.client.name || t('noClient'),
                  when: row.when,
                })}
              >
                {t('change.button')}
              </Button>
            }
          />
        ) : null}
      </div>
    </div>
  );
}

/** What the row has no room for: the client's email and answer, the place, the payment and why it was cancelled. */
function BookingDetails({
  row,
  what,
  trigger,
}: {
  row: BookingRow;
  what: string;
  trigger: ReactNode;
}) {
  const t = useTranslations('web.bookings');
  const line = (label: string, value: ReactNode) => (
    <div className="flex flex-col gap-0.5">
      <dt className="text-sm text-text-secondary">{label}</dt>
      <dd className="text-sm break-words whitespace-pre-line">{value}</dd>
    </div>
  );
  const link = cn('rounded-sm font-medium text-primary hover:underline', focusRing);
  return (
    <Dialog
      trigger={trigger}
      title={what}
      description={t('details.when', { when: row.when })}
      closeLabel={t('close')}
    >
      <dl className="flex flex-col gap-4">
        {line(
          t('columns.client'),
          row.client.email ? (
            <>
              {row.client.name}
              {'\n'}
              <a href={`mailto:${row.client.email}`} className={link}>
                {row.client.email}
              </a>
            </>
          ) : (
            t('noClient')
          ),
        )}
        {line(
          t(`places.${row.place}`),
          row.place !== 'onsite' && row.placeDetails ? (
            <a href={row.placeDetails} target="_blank" rel="noopener noreferrer" className={link}>
              {row.placeDetails}
            </a>
          ) : (
            row.placeDetails || t(row.linkMissing ? 'details.linkMissing' : 'details.noLink')
          ),
        )}
        {row.price && row.orderId
          ? line(
              t('details.payment'),
              <Link href={`${ORDERS_PATH}/${row.orderId}`} className={link}>
                {t('details.order', { price: row.price })}
              </Link>,
            )
          : null}
        {row.question
          ? line(
              row.question,
              row.answer || t(row.answerDeleted ? 'details.answerDeleted' : 'details.noAnswer'),
            )
          : null}
        {row.canceledBy
          ? line(
              t('details.canceledBy'),
              [
                t(`canceledBy.${row.canceledBy}`),
                row.cancelReason,
                row.refundDue && row.orderId ? t('details.refund') : '',
              ]
                .filter(Boolean)
                .join('\n'),
            )
          : null}
      </dl>
      {row.question ? (
        <p className="text-xs text-text-secondary">{t('details.answerKept')}</p>
      ) : null}
    </Dialog>
  );
}

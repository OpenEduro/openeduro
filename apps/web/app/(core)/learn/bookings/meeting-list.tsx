'use client';

import type { MeetingPlace } from '@openeduro/booking/rules';
import { Badge, Button, cn, DataList, SnackbarProvider } from '@openeduro/ui';
import { CalendarPlus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import {
  BOOKING_BADGES,
  STUDENT_BOOKINGS_PATH,
  type BookingBadge,
} from '../../../../lib/booking-forms';
import { pageCount, searchTerm } from '../../../../lib/course-forms';
import { ChangeBookingDialog } from '../../change-booking';
import { cancelMineAction, moveMineAction, myMovesAction } from './actions';

export interface MeetingRow {
  id: string;
  when: string;
  name: string;
  minutes: number;
  position: { number: number; total: number } | null;
  place: MeetingPlace;
  /** Null for a meeting that leads nowhere any more; empty while its link is being made. */
  placeDetails: string | null;
  badge: BookingBadge;
  upcoming: boolean;
  canMove: boolean;
  canCancel: boolean;
  /** What a cancellation now gives back. */
  back: 'refund' | 'package' | 'kept' | 'free';
  cancelHours: number;
}

const PAGE_SIZE = 10;
const TABS = ['upcoming', 'past'] as const;
const ACTIONS = { moves: myMovesAction, move: moveMineAction, cancel: cancelMineAction };
const focusRing =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

interface MeetingListProps {
  rows: readonly MeetingRow[];
  timeZone: string;
}

/** The list of mockup StudentBookings; one person's meetings are few, so the browser searches them. */
export function MeetingList(props: MeetingListProps) {
  const t = useTranslations('web.changeBooking');
  return (
    <SnackbarProvider closeLabel={t('close')}>
      <Meetings {...props} />
    </SnackbarProvider>
  );
}

function Meetings({ rows, timeZone }: MeetingListProps) {
  const t = useTranslations('web.learn.meetings');
  const tBookings = useTranslations('web.bookings');
  const [tab, setTab] = useState<(typeof TABS)[number]>('upcoming');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const list = useRef<HTMLDivElement>(null);
  const inTab = (each: (typeof TABS)[number]) => {
    const found = rows.filter((row) => row.upcoming === (each === 'upcoming'));
    // The nearest upcoming one first; the past come with the latest first already.
    return each === 'upcoming' ? found.toReversed() : found;
  };
  const term = searchTerm(query).toLocaleLowerCase();
  const found = inTab(tab).filter((row) =>
    `${row.when} ${row.name} ${tBookings(`badges.${row.badge}`)}`
      .toLocaleLowerCase()
      .includes(term),
  );
  const pages = pageCount(found.length, PAGE_SIZE);
  const current = Math.min(page, pages);
  return (
    <div className="flex flex-col gap-4">
      <div role="group" aria-label={t('tabs.label')} className="flex flex-wrap gap-2">
        {TABS.map((each) => (
          <button
            key={each}
            type="button"
            aria-pressed={tab === each}
            onClick={() => {
              setTab(each);
              setPage(1);
            }}
            className={cn(
              'h-9 rounded-full border px-4 text-sm font-medium',
              focusRing,
              tab === each
                ? 'border-primary bg-accent text-accent-foreground'
                : 'border-control-border bg-surface text-text-secondary hover:bg-surface-muted',
            )}
          >
            {t(`tabs.${each}`, { count: inTab(each).length })}
          </button>
        ))}
      </div>
      <div ref={list} role="region" aria-label={t('title')} tabIndex={-1} className="outline-none">
        <DataList
          labels={{
            search: t('search'),
            previous: tBookings('list.previous'),
            next: tBookings('list.next'),
            page: (shown, total) => tBookings('list.page', { current: shown, total }),
            loading: tBookings('list.loading'),
            noResults: term ? tBookings('list.noResults', { query }) : t(`none.${tab}`),
            retry: tBookings('list.retry'),
          }}
          state="ready"
          query={query}
          onQueryChange={(next) => {
            setQuery(next);
            setPage(1);
          }}
          page={current}
          pageCount={pages}
          onPageChange={setPage}
          items={found.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE)}
          getKey={(row) => row.id}
          totalCount={rows.length}
          empty={null}
          renderItem={(row) => {
            const what = row.position
              ? tBookings('what.package', {
                  type: row.name,
                  minutes: row.minutes,
                  ...row.position,
                })
              : tBookings('what.single', { type: row.name, minutes: row.minutes });
            return (
              <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
                <div className="flex min-w-0 flex-1 basis-64 flex-col gap-0.5">
                  <span className="font-semibold tabular-nums">{row.when}</span>
                  <span className="text-sm break-words">{what}</span>
                  <span className="text-sm break-words text-text-secondary">
                    {row.placeDetails && row.place !== 'onsite' ? (
                      <a
                        href={row.placeDetails}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={cn('rounded-sm font-medium text-primary underline', focusRing)}
                      >
                        {t('join')}
                      </a>
                    ) : (
                      (row.placeDetails ?? t(`places.${row.place}`)) || t('linkLater')
                    )}
                  </span>
                </div>
                <Badge variant={BOOKING_BADGES[row.badge]}>
                  {tBookings(`badges.${row.badge}`)}
                </Badge>
                {row.upcoming ? (
                  <div className="flex flex-wrap gap-2">
                    <Button asChild variant="outline" size="sm">
                      <a
                        href={`${STUDENT_BOOKINGS_PATH}/${row.id}/calendar`}
                        download
                        aria-label={t('calendarOf', { when: row.when })}
                      >
                        <CalendarPlus aria-hidden="true" />
                        {t('calendar')}
                      </a>
                    </Button>
                    {row.canCancel ? (
                      <ChangeBookingDialog
                        booking={{ id: row.id, when: row.when, what }}
                        canMove={row.canMove}
                        terms={{
                          move: t('terms.move', { hours: row.cancelHours }),
                          cancel: t(`terms.${row.back}`, { hours: row.cancelHours }),
                        }}
                        timeZone={timeZone}
                        actions={ACTIONS}
                        fallbackFocus={list}
                        trigger={
                          <Button
                            variant="outline"
                            size="sm"
                            aria-label={t('changeOf', { when: row.when })}
                          >
                            {tBookings('change.button')}
                          </Button>
                        }
                      />
                    ) : null}
                  </div>
                ) : null}
              </div>
            );
          }}
        />
      </div>
    </div>
  );
}

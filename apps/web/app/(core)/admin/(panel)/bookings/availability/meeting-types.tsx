'use client';

import type { MeetingType } from '@openeduro/booking';
import type { CalendarService } from '@openeduro/booking/rules';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  EmptyState,
  Menu,
  useSnackbar,
} from '@openeduro/ui';
import { CalendarClock } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import type { BookingNotice } from '../../../../../../lib/booking-forms';
import { deleteMeetingTypeAction, setMeetingTypeActiveAction } from '../actions';
import { CopyLink } from '../copy-link';
import { MeetingTypeDialog } from './meeting-type-dialog';

export interface MeetingTypeRow extends MeetingType {
  /** Null for a free meeting. */
  priceText: string | null;
}

/** "Typy spotkań" of mockup Availability: what clients choose from, each created and changed in a dialog. */
export function MeetingTypes({
  types,
  currency,
  services,
  link,
}: {
  types: readonly MeetingTypeRow[];
  currency: string;
  /** The connected ones. */
  services: readonly CalendarService[];
  /** The public booking page; a type's own address is under it. */
  link: string;
}) {
  const t = useTranslations('web.bookings.types');
  const tBookings = useTranslations('web.bookings');
  const tNotices = useTranslations('web.bookingNotices');
  const snackbar = useSnackbar();
  const router = useRouter();
  const [editing, setEditing] = useState<MeetingTypeRow | 'new' | null>(null);
  const [deleting, setDeleting] = useState<MeetingTypeRow | null>(null);
  const [notice, setNotice] = useState<BookingNotice>();
  const [refusal, setRefusal] = useState<BookingNotice>();
  const heading = useRef<HTMLHeadingElement>(null);
  /** What opened the dialog, by its id: a menu's item is gone once the dialog closes. */
  const opener = useRef('');

  const open = (row: MeetingTypeRow | 'new', from: string) => {
    opener.current = from;
    setEditing(row);
  };
  const focusBack = (event: Event) => {
    event.preventDefault();
    (document.getElementById(opener.current) ?? heading.current)?.focus();
  };

  async function toggle(row: MeetingTypeRow) {
    setNotice(undefined);
    const result = await setMeetingTypeActiveAction(row.id, !row.active).catch(() => null);
    if (!result?.ok) return setNotice(result?.notice ?? 'unexpected');
    snackbar.show(t(row.active ? 'closed' : 'opened', { name: row.name }));
    router.refresh();
  }

  const create = (id: string) => (
    <Button id={id} size="sm" aria-haspopup="dialog" onClick={() => open('new', id)}>
      {t('new')}
    </Button>
  );

  return (
    <Card aria-labelledby="meeting-types">
      <CardHeader className="flex-row items-center justify-between gap-3">
        <CardTitle id="meeting-types" ref={heading} tabIndex={-1} className="outline-none">
          {t('title')}
        </CardTitle>
        {types.length > 0 ? create('new-meeting-type') : null}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {notice ? <Alert tone="error">{tNotices(notice)}</Alert> : null}
        {types.length === 0 ? (
          <EmptyState
            headingLevel={3}
            icon={<CalendarClock />}
            title={t('empty')}
            description={t('emptyDescription')}
            action={create('first-meeting-type')}
          />
        ) : (
          <ul className="divide-y divide-border">
            {types.map((row) => (
              <li
                key={row.id}
                className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0"
              >
                <div className="flex min-w-0 flex-1 basis-48 flex-col">
                  <span className="flex flex-wrap items-center gap-2 font-medium">
                    <span className="break-words">{row.name}</span>
                    {row.active ? null : <Badge>{t('inactive')}</Badge>}
                  </span>
                  <span className="text-sm text-text-secondary">
                    {t('summary', {
                      minutes: row.minutes,
                      price: row.priceText ?? t('free'),
                      place: tBookings(`places.${row.place}`),
                    })}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {row.active ? (
                    <CopyLink
                      size="sm"
                      link={`${link}/${row.slug}`}
                      label={t('link')}
                      name={t('linkOf', { name: row.name })}
                    />
                  ) : null}
                  <Button
                    id={`edit-${row.id}`}
                    variant="outline"
                    size="sm"
                    aria-haspopup="dialog"
                    aria-label={t('editOf', { name: row.name })}
                    onClick={() => open(row, `edit-${row.id}`)}
                  >
                    {t('edit')}
                  </Button>
                  <Menu
                    label={t('actions', { name: row.name })}
                    items={[
                      {
                        label: t(row.active ? 'close' : 'open'),
                        onSelect: () => void toggle(row),
                      },
                      {
                        label: t('delete'),
                        tone: 'danger',
                        onSelect: () => {
                          opener.current = `edit-${row.id}`;
                          setRefusal(undefined);
                          setDeleting(row);
                        },
                      },
                    ]}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
      <MeetingTypeDialog
        type={editing}
        currency={currency}
        services={services}
        onClose={() => setEditing(null)}
        onCloseAutoFocus={focusBack}
      />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(next) => {
          if (!next) setDeleting(null);
        }}
        title={t('deleteTitle', { name: deleting?.name ?? '' })}
        description={t('deleteDescription')}
        confirmLabel={t('delete')}
        cancelLabel={tBookings('cancel')}
        closeLabel={tBookings('close')}
        tone="danger"
        onCloseAutoFocus={focusBack}
        onConfirm={async () => {
          if (!deleting) return;
          const result = await deleteMeetingTypeAction(deleting.id).catch(() => null);
          if (!result?.ok) {
            setRefusal(result?.notice ?? 'unexpected');
            throw new Error('refused');
          }
          snackbar.show(t('deleted', { name: deleting.name }));
          router.refresh();
        }}
      >
        {refusal ? <Alert tone="error">{tNotices(refusal)}</Alert> : null}
      </ConfirmDialog>
    </Card>
  );
}

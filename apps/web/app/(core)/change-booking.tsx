'use client';

import { CANCEL_REASON_MAX } from '@openeduro/booking/rules';
import {
  Alert,
  Button,
  Dialog,
  FormField,
  RadioCards,
  Skeleton,
  Textarea,
  useFocusFirstInvalid,
  useSnackbar,
} from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react';
import type { BookingNotice } from '../../lib/booking-forms';
import { SlotPicker } from './slot-picker';

type Result<Value> = { ok: true; value: Value } | { ok: false; notice: BookingNotice };

/** The server actions of whoever changes the meeting: its client, or the team. */
export interface ChangeActions {
  moves: (bookingId: string) => Promise<Result<string[]>>;
  move: (bookingId: string, startsAt: string) => Promise<Result<null>>;
  cancel: (
    bookingId: string,
    reason: string,
  ) => Promise<Result<{ refund: boolean; packageReturned: boolean }>>;
}

const KINDS = ['move', 'cancel'] as const;
type Kind = (typeof KINDS)[number];

/**
 * "Zmień spotkanie" (mockup StudentBookings, D5): moves a meeting to another free time or cancels it. `canMove` is
 * false once the client's free changes ended; the terms say what a cancellation gives back.
 */
export function ChangeBookingDialog({
  booking,
  canMove,
  terms,
  timeZone,
  actions,
  trigger,
  fallbackFocus,
}: {
  booking: { id: string; when: string; what: string };
  canMove: boolean;
  terms: { move: string; cancel: string };
  timeZone: string;
  actions: ChangeActions;
  trigger: ReactNode;
  /** A cancelled meeting's button goes with its row: the focus goes here instead. */
  fallbackFocus: RefObject<HTMLElement | null>;
}) {
  const t = useTranslations('web.changeBooking');
  const tNotices = useTranslations('web.bookingNotices');
  const snackbar = useSnackbar();
  const router = useRouter();
  const ids = useId();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<Kind>(canMove ? 'move' : 'cancel');
  const [starts, setStarts] = useState<readonly string[] | 'failed' | null>(null);
  const [start, setStart] = useState('');
  const [reason, setReason] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [notice, setNotice] = useState<BookingNotice>();
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const changed = useRef(false);
  const { ref: formRef, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();
  const tooLong = reason.trim().length > CANCEL_REASON_MAX;

  async function loadTimes() {
    setStarts(null);
    setStart('');
    const result = await actions.moves(booking.id).catch(() => null);
    if (result?.ok) setStarts(result.value);
    else {
      setStarts('failed');
      setNotice(result?.notice ?? 'unexpected');
    }
  }

  function toggle(next: boolean) {
    setOpen(next);
    if (!next) return;
    changed.current = false;
    setKind(canMove ? 'move' : 'cancel');
    setReason('');
    setSubmitted(false);
    setNotice(undefined);
    if (canMove) void loadTimes();
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingRef.current) return;
    setSubmitted(true);
    setNotice(undefined);
    if (kind === 'move' ? !start : tooLong) {
      focusFirstInvalid();
      return;
    }
    pendingRef.current = true;
    setPending(true);
    const done = (text: string) => {
      changed.current = true;
      snackbar.show(text);
      setOpen(false);
      router.refresh();
    };
    if (kind === 'move') {
      const result = await actions.move(booking.id, start).catch(() => null);
      if (result?.ok) done(t('moved'));
      else {
        setNotice(result?.notice ?? 'unexpected');
        // Somebody took the time meanwhile: offer what is free now.
        if (result?.notice === 'slotTaken') await loadTimes();
      }
    } else {
      const result = await actions.cancel(booking.id, reason).catch(() => null);
      if (result?.ok) {
        const { refund, packageReturned } = result.value;
        done(t(refund ? 'canceledRefund' : packageReturned ? 'canceledPackage' : 'canceled'));
      } else setNotice(result?.notice ?? 'unexpected');
    }
    pendingRef.current = false;
    setPending(false);
  }

  return (
    <Dialog
      trigger={trigger}
      open={open}
      onOpenChange={toggle}
      title={t('title')}
      description={t('meeting', { when: booking.when, what: booking.what })}
      closeLabel={t('close')}
      onCloseAutoFocus={(event) => {
        if (!changed.current) return;
        event.preventDefault();
        fallbackFocus.current?.focus();
      }}
    >
      <form
        ref={formRef}
        noValidate
        onSubmit={save}
        aria-busy={pending || undefined}
        className="flex flex-col gap-4"
      >
        {notice ? <Alert tone="error">{tNotices(notice)}</Alert> : null}
        {canMove ? (
          <div className="flex flex-col gap-2">
            <span id={`${ids}-kind`} className="text-sm font-medium">
              {t('kind')}
            </span>
            <RadioCards
              aria-labelledby={`${ids}-kind`}
              value={kind}
              onValueChange={(next) => {
                setKind(next === 'cancel' ? 'cancel' : 'move');
                setNotice(undefined);
              }}
              className="sm:grid-cols-2"
              options={KINDS.map((each) => ({
                value: each,
                title: t(`kinds.${each}.title`),
                description: t(`kinds.${each}.description`),
              }))}
            />
          </div>
        ) : null}
        <p className="text-sm text-text-secondary">{terms[kind]}</p>
        {kind === 'move' ? (
          starts === 'failed' ? (
            <Button
              type="button"
              variant="outline"
              className="self-start"
              onClick={() => {
                setNotice(undefined);
                void loadTimes();
              }}
            >
              {t('retry')}
            </Button>
          ) : starts ? (
            <SlotPicker
              starts={starts}
              timeZone={timeZone}
              value={start}
              onChange={setStart}
              error={submitted && !start ? t('pickTime') : undefined}
            />
          ) : (
            <div role="status" aria-label={t('loading')}>
              <Skeleton className="h-64 w-full" />
            </div>
          )
        ) : (
          <FormField
            id={`${ids}-reason`}
            label={t('reason')}
            aside={t('counter', { count: reason.trim().length, max: CANCEL_REASON_MAX })}
            hint={t('reasonHint')}
            {...(tooLong ? { error: t('reasonTooLong', { max: CANCEL_REASON_MAX }) } : {})}
          >
            {(props) => (
              <Textarea
                {...props}
                rows={3}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            )}
          </FormField>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => toggle(false)}>
            {t('back')}
          </Button>
          <Button
            type="submit"
            variant={kind === 'cancel' ? 'destructive' : 'primary'}
            aria-disabled={pending || undefined}
          >
            {t(`submit.${kind}`)}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

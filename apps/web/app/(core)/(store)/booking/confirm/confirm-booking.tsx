'use client';

import { Button, Link } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { PUBLIC_BOOKING_PATH, STUDENT_BOOKINGS_PATH } from '../../../../../lib/booking-forms';
import { confirmBookingAction } from './actions';

/** "Potwierdzam": the meeting becomes certain on this press. */
export function ConfirmBooking({ token }: { token: string }) {
  const t = useTranslations('web.booking.confirm');
  const [state, setState] = useState<
    'idle' | 'pending' | 'confirmed' | 'invalid' | 'tooMany' | 'unexpected'
  >('idle');
  const heading = useRef<HTMLHeadingElement>(null);
  const settled = state !== 'idle' && state !== 'pending';
  // The button goes with its answer: the focus moves to what the page now says.
  useEffect(() => {
    if (settled) heading.current?.focus();
  }, [settled, state]);

  async function confirm() {
    if (state === 'pending') return;
    setState('pending');
    setState(await confirmBookingAction(token).catch(() => 'unexpected' as const));
  }

  return (
    <section
      aria-labelledby="confirm-booking-title"
      className="mx-auto flex w-full max-w-150 flex-col items-start gap-4 rounded-xl border border-border bg-surface p-6 sm:p-8"
    >
      <h1
        ref={heading}
        id="confirm-booking-title"
        tabIndex={-1}
        className="text-2xl font-semibold outline-none"
      >
        {t(state === 'confirmed' ? 'confirmed' : 'title')}
      </h1>
      <p role="status">{t(`text.${state === 'pending' ? 'idle' : state}`)}</p>
      {state === 'confirmed' ? (
        <Button asChild>
          <Link href={STUDENT_BOOKINGS_PATH}>{t('mine')}</Link>
        </Button>
      ) : state === 'invalid' ? (
        <Button asChild variant="outline">
          <Link href={PUBLIC_BOOKING_PATH}>{t('again')}</Link>
        </Button>
      ) : state === 'tooMany' ? null : (
        <Button onClick={() => void confirm()} aria-disabled={state === 'pending' || undefined}>
          {t('button')}
        </Button>
      )}
    </section>
  );
}

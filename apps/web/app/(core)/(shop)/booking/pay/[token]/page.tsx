import { checkoutBillingOffer } from '@openeduro/app';
import { bookingByToken } from '@openeduro/booking';
import { withTenant } from '@openeduro/db';
import { Button, Link } from '@openeduro/ui';
import type { Metadata } from 'next';
import { getLocale, getTranslations } from 'next-intl/server';
import {
  PUBLIC_BOOKING_PATH,
  STUDENT_BOOKINGS_PATH,
  meetingWhen,
} from '../../../../../../lib/booking-forms';
import { getOrm } from '../../../../../../lib/db';
import { legalLinks } from '../../../../../../lib/legal';
import { studentPlatform } from '../../../../../../lib/student-platform';
import { CheckoutBillingOffer } from '../../../checkout/checkout-form';
import { CheckoutLegal } from '../../../checkout/consents';
import { BookingPayForm } from './pay-form';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.booking.pay');
  return { title: t('title') };
}

/**
 * The payment for a held meeting (ADR 0058, D2), in the frame of mockup Checkout: an order of its own, for a quarter of
 * an hour. Once paid or given up, the page says so and leads on.
 */
export default async function BookingPayPage({ params }: { params: Promise<{ token: string }> }) {
  const area = await studentPlatform();
  if (area.closed) return null;
  const { token } = await params;
  const tenantId = area.platform.id;
  const { booking, offer } = await withTenant(await getOrm(), tenantId, async (em) => {
    const context = { em, tenantId };
    return {
      booking: await bookingByToken(context, token),
      offer: await checkoutBillingOffer(context),
    };
  });
  const t = await getTranslations('web.booking.pay');
  const locale = await getLocale();
  const open =
    booking?.status === 'held' &&
    booking.awaits === 'payment' &&
    booking.heldUntil !== null &&
    booking.heldUntil > new Date();
  if (!open) {
    // A payment that began in time keeps it until Stripe says how it ended.
    const underway = booking?.status === 'held' && booking.orderId !== null;
    const done = booking?.status === 'confirmed';
    return (
      <section
        aria-labelledby="booking-pay-title"
        className="mx-auto flex w-full max-w-150 flex-col items-start gap-4 rounded-xl border border-border bg-surface p-6 sm:p-8"
      >
        <h1 id="booking-pay-title" className="text-2xl font-semibold">
          {t(underway ? 'underwayTitle' : done ? 'doneTitle' : 'endedTitle')}
        </h1>
        <p>{t(underway ? 'underwayText' : done ? 'doneText' : 'endedText')}</p>
        <Button asChild>
          {underway ? (
            <Link href={`${PUBLIC_BOOKING_PATH}/pay/${encodeURIComponent(token)}`}>
              {t('refresh')}
            </Link>
          ) : (
            <Link href={done ? STUDENT_BOOKINGS_PATH : PUBLIC_BOOKING_PATH}>
              {t(done ? 'mine' : 'again')}
            </Link>
          )}
        </Button>
      </section>
    );
  }
  const { client } = booking;
  return (
    <>
      <h1 className="text-2xl font-semibold">{t('title')}</h1>
      <CheckoutBillingOffer billingOffer={offer}>
        <CheckoutLegal links={await legalLinks(area)} platformName={area.platform.name}>
          <BookingPayForm
            token={token}
            meeting={{
              name: booking.typeName,
              minutes: booking.minutes,
              when: meetingWhen(booking.startsAt, locale, client.timeZone),
              timeZone: client.timeZone,
              place: booking.place,
              cancelHours: booking.cancelHours,
            }}
            price={booking.price}
            heldUntil={(booking.heldUntil ?? new Date()).toISOString()}
            client={{ name: client.name, email: client.email }}
            platformName={area.platform.name}
          />
        </CheckoutLegal>
      </CheckoutBillingOffer>
    </>
  );
}

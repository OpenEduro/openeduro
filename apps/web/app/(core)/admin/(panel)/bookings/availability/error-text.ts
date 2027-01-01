import { useTranslations } from 'next-intl';
import type { BookingFieldError } from '../../../../../../lib/booking-forms';

/** A field's error in the screen's words. */
export function useBookingErrorText(): (
  error: BookingFieldError | undefined,
) => string | undefined {
  const t = useTranslations('web.bookings.errors');
  return (error) => error && t(error.key, error.values);
}

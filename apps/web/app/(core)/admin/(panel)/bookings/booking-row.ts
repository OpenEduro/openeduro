import type { BookingDetail } from '@openeduro/booking';
import { ANSWER_KEPT_DAYS, type MeetingPlace } from '@openeduro/booking/rules';
import { bookingBadge, meetingWhen, type BookingBadge } from '../../../../../lib/booking-forms';
import { formatMoney } from '../../../../../lib/price-forms';

/** A meeting as the panel's lists show it, with its times by the platform's clock. */
export interface BookingRow {
  id: string;
  when: string;
  client: { name: string; email: string; userId: string | null };
  type: string;
  minutes: number;
  position: { number: number; total: number } | null;
  /** The price of a meeting paid on its own; null for a free one and one of a package. */
  price: string | null;
  place: MeetingPlace;
  /** Empty while Google or Zoom still owes the link. */
  placeDetails: string;
  linkMissing: boolean;
  badge: BookingBadge;
  /** Certain and not begun: the team may move or cancel it. */
  changeable: boolean;
  question: string;
  answer: string;
  /** The time to keep the answer is over, whether there was one or not. */
  answerDeleted: boolean;
  orderId: string | null;
  canceledBy: BookingDetail['canceledBy'];
  cancelReason: string;
  /** The cancellation gives the order's money back. */
  refundDue: boolean;
}

export function bookingRow(
  booking: BookingDetail,
  { locale, timeZone, now }: { locale: string; timeZone: string; now: Date },
): BookingRow {
  const { amount, currency } = booking.price;
  return {
    id: booking.id,
    when: meetingWhen(booking.startsAt, locale, timeZone),
    client: {
      name: booking.client.name,
      email: booking.client.email,
      userId: booking.userId,
    },
    type: booking.typeName,
    minutes: booking.minutes,
    position: booking.position,
    price: amount > 0 && !booking.packageId ? formatMoney(amount, currency, locale) : null,
    place: booking.place,
    placeDetails: booking.placeDetails,
    linkMissing: booking.linkMissing && booking.status === 'confirmed' && booking.endsAt > now,
    badge: bookingBadge(booking, now),
    changeable: booking.status === 'confirmed' && booking.startsAt > now,
    question: booking.question,
    answer: booking.answer,
    answerDeleted:
      now.getTime() - booking.endsAt.getTime() > ANSWER_KEPT_DAYS * 24 * 60 * 60 * 1000,
    orderId: booking.orderId,
    canceledBy: booking.canceledBy,
    cancelReason: booking.cancelReason,
    refundDue: booking.refundDue,
  };
}

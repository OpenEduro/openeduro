import { defineEvent } from '@openeduro/platform';
import { z } from 'zod';

const booking = z.object({ bookingId: z.uuid() });

/** A meeting is certain: booked for free, with a package, confirmed by email or paid. */
export const bookingConfirmed = defineEvent('booking.confirmed', booking);

/** A meeting's time or place changed. */
export const bookingChanged = defineEvent(
  'booking.changed',
  z.object({
    bookingId: z.uuid(),
    what: z.enum(['time', 'place']),
    by: z.enum(['client', 'team']),
  }),
);

/** A meeting was cancelled; the app tells both sides and gives the money back when it is due. */
export const bookingCanceled = defineEvent('booking.canceled', booking);

/** A held time's end has come (queued for then): the app gives its unpaid order up and frees the time. */
export const bookingHoldEnds = defineEvent('booking.hold-ends', booking);

/** A day before the meeting (queued for then). `startsAt` tells whether it was moved since. */
export const bookingReminderDue = defineEvent(
  'booking.reminder-due',
  z.object({ bookingId: z.uuid(), startsAt: z.iso.datetime() }),
);

/** The client's answer is no longer needed (queued for then). */
export const bookingAnswerEnds = defineEvent('booking.answer-ends', booking);

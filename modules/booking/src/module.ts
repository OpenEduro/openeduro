import { defineModule } from '@openeduro/platform';
import { Booking, BookingAvailability, BookingPackage, BookingType } from './entity';
import {
  bookingAnswerEnds,
  bookingCanceled,
  bookingChanged,
  bookingConfirmed,
  bookingHoldEnds,
  bookingReminderDue,
} from './events';
import { Migration20270101192427BookingInit } from './migrations/Migration20270101192427BookingInit';

/** 1:1 meetings (PLAN Phase 5, ADR 0058). The app takes the payments, gives the refunds and sends the emails. */
export const bookingModule = defineModule({
  id: 'booking',
  version: '1.0.0',
  dependsOn: ['courses'],
  entities: [BookingAvailability, BookingType, BookingPackage, Booking],
  migrations: [
    { name: 'Migration20270101192427BookingInit', class: Migration20270101192427BookingInit },
  ],
  emits: [
    bookingConfirmed,
    bookingChanged,
    bookingCanceled,
    bookingHoldEnds,
    bookingReminderDue,
    bookingAnswerEnds,
  ],
});

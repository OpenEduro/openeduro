import { defineModule } from '@openeduro/platform';
import {
  Booking,
  BookingAvailability,
  BookingConnection,
  BookingPackage,
  BookingType,
} from './entity';
import {
  bookingAnswerEnds,
  bookingCanceled,
  bookingChanged,
  bookingConfirmed,
  bookingHoldEnds,
  bookingLinked,
  bookingReminderDue,
  bookingSyncDue,
} from './events';
import { Migration20270101192427BookingInit } from './migrations/Migration20270101192427BookingInit';
import { Migration20270101213155MeetingServices } from './migrations/Migration20270101213155MeetingServices';

/** 1:1 meetings (PLAN Phase 5, ADR 0058, 0059). The app takes the payments, gives the refunds and sends the emails. */
export const bookingModule = defineModule({
  id: 'booking',
  version: '1.0.0',
  dependsOn: ['courses'],
  entities: [BookingAvailability, BookingConnection, BookingType, BookingPackage, Booking],
  migrations: [
    { name: 'Migration20270101192427BookingInit', class: Migration20270101192427BookingInit },
    {
      name: 'Migration20270101213155MeetingServices',
      class: Migration20270101213155MeetingServices,
    },
  ],
  emits: [
    bookingConfirmed,
    bookingChanged,
    bookingCanceled,
    bookingHoldEnds,
    bookingReminderDue,
    bookingAnswerEnds,
    bookingLinked,
    bookingSyncDue,
  ],
});

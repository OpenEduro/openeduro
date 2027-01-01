import type { EventBus, TenantContext } from '@openeduro/platform';
import { lockCalendar } from './availability';
import { cancelForAccount } from './bookings';
import { askAgain } from './connections';
import { Booking, BookingPackage } from './entity';
import { bookingSyncDue } from './events';

export interface ExportedBooking {
  meeting: string;
  startsAt: string;
  endsAt: string;
  status: string;
  place: string;
  placeDetails: string;
  clientName: string;
  clientEmail: string;
  question: string;
  answer: string;
  orderId: string | null;
  package: string | null;
  canceledAt: string | null;
  canceledBy: string | null;
  cancelReason: string;
  createdAt: string;
}

export interface ExportedPackage {
  title: string;
  meeting: string;
  total: number;
  userId: string;
  stoppedAt: string | null;
  createdAt: string;
}

/** Every meeting, or one person's, for the exports (D9); times held but never confirmed are left out. */
export async function exportBookings(
  { em }: TenantContext,
  { userId }: { userId?: string } = {},
): Promise<{ bookings: ExportedBooking[]; packages: ExportedPackage[] }> {
  const whose = userId ? { userId } : {};
  const bookings = await em.find(
    Booking,
    { ...whose, status: { $in: ['confirmed', 'canceled'] } },
    { orderBy: { startsAt: 'asc', id: 'asc' }, populate: ['package'] },
  );
  const packages = await em.find(BookingPackage, whose, {
    orderBy: { createdAt: 'asc', id: 'asc' },
    populate: ['type'],
  });
  return {
    bookings: bookings.map((row) => ({
      meeting: row.typeName,
      startsAt: row.startsAt.toISOString(),
      endsAt: row.endsAt.toISOString(),
      status: row.status,
      place: row.place,
      placeDetails: row.placeDetails,
      clientName: row.clientName,
      clientEmail: row.clientEmail,
      question: row.question,
      answer: row.answer,
      orderId: row.orderId ?? null,
      package: row.package?.title ?? null,
      canceledAt: row.canceledAt?.toISOString() ?? null,
      canceledBy: row.canceledBy ?? null,
      cancelReason: row.cancelReason,
      createdAt: row.createdAt.toISOString(),
    })),
    packages: packages.map((row) => ({
      title: row.title,
      meeting: row.type.name,
      total: row.total,
      userId: row.userId,
      stoppedAt: row.revokedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
    })),
  };
}

/**
 * Takes a person out of the calendar with their account (D9): their upcoming meetings are cancelled, on the same terms
 * as when they cancel themselves, and the meetings stay for the team's statistics without them.
 */
export async function deleteStudentBookings(
  context: TenantContext,
  events: EventBus,
  { userId, email, now = new Date() }: { userId: string; email: string; now?: Date },
): Promise<void> {
  await lockCalendar(context);
  await cancelForAccount(context, events, { userId, now });
  const { em } = context;
  const clientEmail = email.trim().toLowerCase();
  await em.nativeDelete(Booking, { clientEmail, status: 'held', orderId: null });
  const rows = await em.find(
    Booking,
    { $or: [{ userId }, { userId: null, clientEmail }] },
    { refresh: true },
  );
  for (const row of rows) {
    em.assign(row, {
      userId: null,
      clientName: '',
      clientEmail: '',
      searchKey: '',
      answer: '',
      cancelReason: '',
      tokenHash: null,
      package: null,
      packageUsed: false,
    });
    askAgain(row);
  }
  await em.flush();
  // Their name goes from the creator's calendar too (ADR 0059).
  for (const { id } of rows) await events.emit(context, bookingSyncDue, { bookingId: id });
  await em.nativeDelete(BookingPackage, { userId });
}

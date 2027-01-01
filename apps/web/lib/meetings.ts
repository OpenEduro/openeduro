import { studentBookings, studentPackages, takesBookings } from '@openeduro/booking';
import { withTenant } from '@openeduro/db';
import { cache } from 'react';
import { getOrm } from './db';

/** Whether the platform has anything to book now, looked up once per request: its public menu depends on it. */
export const platformTakesBookings = cache(async (tenantId: string): Promise<boolean> =>
  withTenant(await getOrm(), tenantId, (em) => takesBookings({ em, tenantId })),
);

/** The person's meetings and the packages they may book from, looked up once per request (ADR 0058). */
export const meetingsOf = cache(async (tenantId: string, userId: string) =>
  withTenant(await getOrm(), tenantId, async (em) => {
    const context = { em, tenantId };
    const bookings = await studentBookings(context, userId);
    const last = bookings.toSorted((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
    return {
      bookings,
      /** The clock they chose when they booked last; null before that. */
      timeZone: last?.client.timeZone ?? null,
      packages: (await studentPackages(context, userId)).map(({ total, used, type, ...each }) => ({
        ...each,
        total,
        left: Math.max(total - used, 0),
        type: { name: type.name, slug: type.slug },
      })),
    };
  }),
);

/** "Spotkania" in the student's menu: where something can be booked, or they have meetings or packages. */
export const showsMeetings = cache(async (tenantId: string, userId: string): Promise<boolean> => {
  if (await platformTakesBookings(tenantId)) return true;
  const { bookings, packages } = await meetingsOf(tenantId, userId);
  return bookings.length + packages.length > 0;
});

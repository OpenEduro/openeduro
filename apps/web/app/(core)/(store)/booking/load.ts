import {
  freeMeetingStarts,
  meetingTypes,
  studentPackages,
  type MeetingType,
} from '@openeduro/booking';
import { withTenant } from '@openeduro/db';
import type { TenantContext } from '@openeduro/platform';
import { cache } from 'react';
import { getOrm } from '../../../../lib/db';
import { studentVisitor } from '../../../../lib/student-platform';

/** A type this visitor may book, with the meetings left in their packages for it. */
export interface BookableType extends MeetingType {
  left: number;
}

/**
 * What the visitor may book: the types open to everyone and those they hold a package for, even closed ones (D4).
 * Looked up once per request; `user` is the signed-in person of this platform, or null.
 */
export const bookingVisit = cache(async () => {
  const visit = await studentVisitor();
  const user = visit.status === 'signed-in' && visit.role ? visit.session.user : null;
  const { area } = visit;
  if (visit.status === 'closed') return { area, user, types: [] };
  const tenantId = area.platform.id;
  const types = await withTenant(await getOrm(), tenantId, (em) =>
    bookableTypes({ em, tenantId }, user?.id ?? null),
  );
  return { area, user, types };
});

export async function bookableTypes(
  context: TenantContext,
  userId: string | null,
): Promise<BookableType[]> {
  const packages = userId ? await studentPackages(context, userId) : [];
  return (await meetingTypes(context))
    .map((type) => ({
      ...type,
      left: packages
        .filter((each) => each.type.id === type.id)
        .reduce((sum, { total, used }) => sum + Math.max(total - used, 0), 0),
    }))
    .filter(({ active, left }) => active || left > 0);
}

/** The times the type can be booked at, as the browser gets them. */
export async function startsOf(
  context: TenantContext,
  meeting: MeetingType,
  timeZone: string,
): Promise<string[]> {
  const starts = await freeMeetingStarts(context, { meeting, timeZone });
  return starts.map((start) => start.toISOString());
}

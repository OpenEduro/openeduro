import type { InferEntity } from '@mikro-orm/core';
import type { TenantContext } from '@openeduro/platform';
import { lockCalendar } from './availability';
import { Booking, BookingPackage } from './entity';
import { PACKAGE_SCHEMA, type PackageInput } from './schemas';
import { requireType, typeOf, type MeetingType } from './types';

type PackageRow = InferEntity<typeof BookingPackage>;

export interface StudentPackage {
  id: string;
  title: string;
  type: MeetingType;
  total: number;
  /** Booked or held meetings, the ones that took place included. */
  used: number;
  productId: string;
  createdAt: Date;
}

/**
 * Gives somebody the meetings of a package, once for a source (D4). The same source again, e.g. an instalment paid
 * late, makes a stopped package count again.
 */
export async function givePackage(
  context: TenantContext,
  input: PackageInput,
  now: Date = new Date(),
): Promise<void> {
  const { typeId, ...data } = PACKAGE_SCHEMA.parse(input);
  await lockCalendar(context);
  const { em, tenantId } = context;
  const known = await em.findOne(
    BookingPackage,
    { source: data.source, productId: data.productId },
    { refresh: true },
  );
  if (known) known.revokedAt = null;
  else {
    const type = await requireType(context, typeId);
    em.create(BookingPackage, { tenantId, ...data, type, revokedAt: null, createdAt: now });
  }
  await em.flush();
}

async function usedBy({ em }: TenantContext, rows: PackageRow[]): Promise<Map<string, number>> {
  const used = new Map<string, number>();
  if (rows.length === 0) return used;
  const bookings = await em.find(
    Booking,
    { package: { $in: rows.map(({ id }) => id) }, packageUsed: true },
    { fields: ['package'] },
  );
  for (const booking of bookings) {
    const id = booking.package?.id;
    if (id) used.set(id, (used.get(id) ?? 0) + 1);
  }
  return used;
}

/** The oldest package of the type with a meeting left, or null. */
export async function usablePackage(
  context: TenantContext,
  { userId, typeId }: { userId: string; typeId: string },
): Promise<PackageRow | null> {
  const rows = await context.em.find(
    BookingPackage,
    { userId, type: typeId, revokedAt: null },
    { orderBy: { createdAt: 'asc', id: 'asc' }, refresh: true },
  );
  const used = await usedBy(context, rows);
  return rows.find((row) => (used.get(row.id) ?? 0) < row.total) ?? null;
}

/** A person's packages that count, the oldest first. */
export async function studentPackages(
  context: TenantContext,
  userId: string,
): Promise<StudentPackage[]> {
  const rows = await context.em.find(
    BookingPackage,
    { userId, revokedAt: null },
    { orderBy: { createdAt: 'asc', id: 'asc' }, populate: ['type'] },
  );
  const used = await usedBy(context, rows);
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    type: typeOf(row.type),
    total: row.total,
    used: used.get(row.id) ?? 0,
    productId: row.productId,
    createdAt: row.createdAt,
  }));
}

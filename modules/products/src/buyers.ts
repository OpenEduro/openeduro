import type { EventBus, TenantContext } from '@openeduro/platform';
import { z } from 'zod';
import { ProductAccess } from './entity';
import { ProductError, isId } from './errors';
import { productAccessGranted } from './events';
import { ACCESS_SOURCES, type AccessSource } from './rules';
import { oneOf, requireProduct } from './rows';

// Mockup ProductBuyers (ADR 0035): who has a product, and the creator's changes to their access.

/** A person's access to the product. The app adds their name, email and what they paid. */
export interface ProductBuyer {
  accessId: string;
  userId: string;
  source: AccessSource;
  grantedAt: Date;
  /** When the access ended or ends; null is access without an end. */
  accessUntil: Date | null;
}

const PERSON_SCHEMA = z.object({ productId: z.uuid(), userId: z.uuid() });
type Person = z.input<typeof PERSON_SCHEMA>;

/** Everyone who has or had the product, newest first (hundreds at most: the app searches and pages them). */
export async function productBuyers(
  context: TenantContext,
  productId: string,
): Promise<ProductBuyer[]> {
  if (!isId(productId)) return [];
  const rows = await context.em.find(
    ProductAccess,
    { product: productId },
    { orderBy: { grantedAt: 'desc', id: 'asc' } },
  );
  return rows.map((row) => ({
    accessId: row.id,
    userId: row.userId,
    source: oneOf(ACCESS_SOURCES, row.source),
    grantedAt: row.grantedAt,
    accessUntil: row.accessUntil ?? null,
  }));
}

/** The person's access to the product that lasts at `now`, or `not-found`. */
async function lastingAccess(context: TenantContext, person: Person, now: Date) {
  const { productId, userId } = PERSON_SCHEMA.parse(person);
  const product = await requireProduct(context, productId, { lock: true });
  const access = await context.em.findOne(ProductAccess, { product: product.id, userId });
  if (!access || (access.accessUntil != null && access.accessUntil <= now)) {
    throw new ProductError('not-found');
  }
  return access;
}

/**
 * Ends access given by hand or for free at `now`. A purchase's access ends only with its refund
 * (`not-revocable`, ADR 0032); access that already ended is `not-found`.
 */
export async function revokeProductAccess(
  context: TenantContext,
  person: Person,
  now: Date = new Date(),
): Promise<{ accessId: string; grantedAt: Date }> {
  const access = await lastingAccess(context, person, now);
  if (access.source === 'purchase') throw new ProductError('not-revocable');
  access.accessUntil = now;
  await context.em.flush();
  return { accessId: access.id, grantedAt: access.grantedAt };
}

/** Announces a lasting access again, so its email with the download link goes out again (`not-found` otherwise). */
export async function resendProductAccess(
  context: TenantContext,
  events: EventBus,
  person: Person,
  now: Date = new Date(),
): Promise<void> {
  const access = await lastingAccess(context, person, now);
  await events.emit(context, productAccessGranted, { accessId: access.id, notify: true });
}

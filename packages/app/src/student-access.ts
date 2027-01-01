import type { MikroORM } from '@mikro-orm/postgresql';
import type { Auth } from '@openeduro/auth';
import { stopPackages } from '@openeduro/booking';
import { getCourse } from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import { EnrolmentError, endCourseAccess, enrolStudent } from '@openeduro/enrolments';
import { paidAtFor } from '@openeduro/payments';
import type { EventBus, TenantContext } from '@openeduro/platform';
import {
  ProductError,
  bundlesContaining,
  getProduct,
  grantProductAccess,
  revokeProductAccess,
} from '@openeduro/products';
import { accessSource } from './booking';
import { coursePaidAt } from './purchases';

// Access a creator gives and takes away by hand (ADR 0038), composed over courses, products and payments.

/** A course or product someone gets access to. */
export interface AccessTarget {
  kind: 'course' | 'product';
  refId: string;
}

/**
 * - `not-found`: no such student on the platform, or no lasting access to end;
 * - `item-gone`: the course or product no longer exists;
 * - `has-access`: the access lasts already;
 * - `course-full`: no seat left;
 * - `not-revocable`: an order pays for it, so only its refund ends the access;
 * - `already-student`: the person is on the platform already.
 */
export type StudentAccessCode =
  'not-found' | 'item-gone' | 'has-access' | 'course-full' | 'not-revocable' | 'already-student';

/** An expected refusal; screens show their own translated text for `code`. */
export class StudentAccessError extends Error {
  readonly code: StudentAccessCode;

  constructor(code: StudentAccessCode) {
    super(`Student access error: ${code}`);
    this.name = 'StudentAccessError';
    this.code = code;
  }
}

/** The modules' refusals of a grant, as one kind of error; anything else is passed on. */
function grantRefusal(error: unknown): unknown {
  if (error instanceof EnrolmentError) {
    if (error.code === 'already-enrolled') return new StudentAccessError('has-access');
    if (error.code === 'course-full') return new StudentAccessError('course-full');
    if (error.code === 'not-found') return new StudentAccessError('item-gone');
  }
  if (error instanceof ProductError) {
    if (error.code === 'has-access') return new StudentAccessError('has-access');
    if (error.code === 'not-found') return new StudentAccessError('item-gone');
  }
  return error;
}

/**
 * Gives a product by hand, without an end, in the caller's transaction; a bundle's courses open too, as with a
 * purchase, and a course the person already has stays as it is. Answers the access's id.
 */
export async function openProductByHand(
  context: TenantContext,
  events: EventBus,
  { productId, userId, notify }: { productId: string; userId: string; notify: boolean },
  now: Date = new Date(),
): Promise<string> {
  const product = await getProduct(context, productId);
  if (!product) throw new ProductError('not-found');
  const accessId = await grantProductAccess(
    context,
    events,
    { productId: product.id, userId, notify },
    now,
  );
  for (const item of product.items) {
    if (item.kind !== 'course') continue;
    await enrolStudent(context, events, {
      courseId: item.refId,
      userId,
      accessUntil: null,
      welcome: false,
      now,
    }).catch((error: unknown) => {
      if (!(error instanceof EnrolmentError && error.code === 'already-enrolled')) throw error;
    });
  }
  return accessId;
}

/**
 * Opens a course or product by hand, without an end, in the caller's transaction, and answers the id of the
 * enrolment or the product access. The caller makes the user a student first. Refusals: `StudentAccessError`.
 */
export async function openAccess(
  context: TenantContext,
  events: EventBus,
  { userId, target, notify }: { userId: string; target: AccessTarget; notify: boolean },
  now: Date = new Date(),
): Promise<string> {
  try {
    if (target.kind === 'product') {
      return await openProductByHand(
        context,
        events,
        { productId: target.refId, userId, notify },
        now,
      );
    }
    return await enrolStudent(context, events, {
      courseId: target.refId,
      userId,
      accessUntil: null,
      welcome: notify,
      now,
    });
  } catch (error) {
    throw grantRefusal(error);
  }
}

export interface StudentPanelServices {
  auth: Auth;
  orm: MikroORM;
  events: EventBus;
}

/** "Przyznaj dostęp" (mockup StudentDetail): a student of the platform gets an item, with no order or invoice. */
export async function grantStudentAccess(
  { auth, orm, events }: StudentPanelServices,
  tenantId: string,
  input: { userId: string; target: AccessTarget; notify: boolean },
): Promise<void> {
  if (!(await auth.studentOf(tenantId, input.userId))) throw new StudentAccessError('not-found');
  await withTenant(orm, tenantId, (em) => openAccess({ em, tenantId }, events, input));
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Whether an order still pays for the item, bought on its own or in a bundle. A course sold for a number of days is
 * paid for only as long as they last.
 */
export async function isPaidFor(
  context: TenantContext,
  userId: string,
  target: AccessTarget,
  now: Date = new Date(),
): Promise<boolean> {
  if (target.kind === 'course') {
    const paidAt = await coursePaidAt(context, target.refId, userId);
    const days = (await getCourse(context, target.refId))?.accessDays ?? null;
    return paidAt !== null && (days === null || paidAt.getTime() + days * DAY_MS > now.getTime());
  }
  const bundles = await bundlesContaining(context, target);
  const items = [target, ...bundles.map((refId) => ({ kind: 'product', refId }))];
  return (await paidAtFor(context, userId, items)) !== null;
}

/**
 * "Odbierz" (mockups StudentDetail, ProductBuyers): ends access given by hand or for free. What an order still pays
 * for is `not-revocable`, also when the person was given it before they bought it: the access keeps its first source,
 * so payments is asked (ADR 0038), once the access is locked: a refusal undoes the caller's transaction.
 */
export async function endStudentAccess(
  context: TenantContext,
  events: EventBus,
  { userId, target }: { userId: string; target: AccessTarget },
  now: Date = new Date(),
): Promise<void> {
  try {
    if (target.kind === 'course') {
      await endCourseAccess(context, { courseId: target.refId, userId }, now);
    } else {
      const { accessId } = await revokeProductAccess(
        context,
        { productId: target.refId, userId },
        now,
      );
      // Meetings it gave go with it (ADR 0058).
      await stopPackages(context, events, { source: accessSource(accessId), cancel: 'team', now });
    }
  } catch (error) {
    if (error instanceof EnrolmentError || error instanceof ProductError) {
      if (error.code === 'not-revocable') throw new StudentAccessError('not-revocable');
      if (error.code === 'not-found') throw new StudentAccessError('not-found');
    }
    throw error;
  }
  if (await isPaidFor(context, userId, target, now)) throw new StudentAccessError('not-revocable');
}

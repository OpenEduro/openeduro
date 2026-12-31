import { getCourse } from '@openeduro/courses';
import type { EventBus, TenantContext } from '@openeduro/platform';
import { z } from 'zod';
import { lockCourse } from './enrolments';
import { Enrolment } from './entity';
import { studentEnrolled } from './events';

const DAY_MS = 24 * 60 * 60 * 1000;
const isId = (value: string): boolean => z.uuid().safeParse(value).success;

/** A course a buyer bought, as payments sees it now (ADR 0030). */
export interface PurchasedAccess {
  courseId: string;
  userId: string;
  /** When the latest order that still pays for the course was paid; null when none does any more. */
  paidAt: Date | null;
}

/** The later of two ends of access; null is without an end. */
const later = (a: Date | null, b: Date | null): Date | null =>
  a === null || b === null ? null : a > b ? a : b;

/**
 * Follows a purchase of a course (ADR 0030), run by the jobs of the payments' order events, so again and in any
 * order:
 * - a course paid for opens to its buyer (`purchase`, with the welcome) for the course's access days from the
 *   payment, or extends the access they have (access that had ended counts as bought from then on); the capacity is not checked, as the course is paid;
 * - a course the buyer was trying becomes bought, with the welcome (ADR 0053);
 * - a course nothing pays for any more closes at `now` when a purchase opened it; access the creator gave stays.
 * The buyer is a student of the platform already: the checkout made them one.
 */
export async function followPurchase(
  context: TenantContext,
  events: EventBus,
  { courseId, userId, paidAt }: PurchasedAccess,
  now: Date = new Date(),
): Promise<void> {
  // The lock first, as enrolling: a course deleted meanwhile is then gone.
  await lockCourse(context, courseId);
  const course = await getCourse(context, courseId);
  if (!course) return;
  const { em, tenantId } = context;
  const enrolment = await em.findOne(Enrolment, { courseId: course.id, userId });

  if (paidAt === null) {
    if (enrolment?.source !== 'purchase') return;
    const until = enrolment.accessUntil ?? null;
    if (until === null || until > now) {
      enrolment.accessUntil = now;
      await em.flush();
    }
    return;
  }

  const accessUntil =
    course.accessDays === null ? null : new Date(paidAt.getTime() + course.accessDays * DAY_MS);
  if (enrolment?.source === 'trial') {
    // Paid for days that are over: the trial opened after them.
    if (accessUntil !== null && accessUntil <= now) return;
    enrolment.source = 'purchase';
    enrolment.accessUntil = later(enrolment.accessUntil ?? null, accessUntil);
    await em.flush();
    await events.emit(context, studentEnrolled, { enrolmentId: enrolment.id, welcome: true });
    return;
  }
  if (enrolment) {
    const extended = later(enrolment.accessUntil ?? null, accessUntil);
    if (extended?.getTime() !== enrolment.accessUntil?.getTime()) {
      // What the purchase reopens is the purchase's: its refund closes it (ADR 0038).
      const ended = enrolment.accessUntil != null && enrolment.accessUntil <= now;
      if (ended && (extended === null || extended > now)) enrolment.source = 'purchase';
      enrolment.accessUntil = extended;
      await em.flush();
    }
    return;
  }
  const created = em.create(Enrolment, {
    tenantId,
    courseId: course.id,
    userId,
    accessUntil,
    source: 'purchase',
    enrolledAt: paidAt,
    startedAt: null,
    completedAt: null,
    lastActivityAt: null,
  });
  await em.flush();
  await events.emit(context, studentEnrolled, { enrolmentId: created.id, welcome: true });
}

/** A buyer's access to a course, as the order history tells it (ADR 0037). */
export interface CourseAccess {
  courseId: string;
  /** One of `ENROLMENT_SOURCES`. */
  source: string;
  enrolledAt: Date;
  /** The end of access; null is access without an end. */
  accessUntil: Date | null;
}

/** When the user's access to each of these courses opened and until when; courses they have none to are left out. */
export async function courseAccessOf(
  { em }: TenantContext,
  userId: string,
  courseIds: readonly string[],
): Promise<CourseAccess[]> {
  const ids = courseIds.filter(isId);
  if (!isId(userId) || ids.length === 0) return [];
  const rows = await em.find(
    Enrolment,
    { userId, courseId: { $in: ids } },
    { orderBy: { enrolledAt: 'asc', id: 'asc' } },
  );
  return rows.map((row) => ({
    courseId: row.courseId,
    source: row.source,
    enrolledAt: row.enrolledAt,
    accessUntil: row.accessUntil ?? null,
  }));
}

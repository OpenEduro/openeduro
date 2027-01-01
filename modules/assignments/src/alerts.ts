import type { EventBus, TenantContext } from '@openeduro/platform';
import { WorkAlert } from './entity';
import { workAlertsDue } from './events';

// The team's email about new work (ADR 0056): the first at once, the next ones together. The app says what is new work
// (an assignment's or a quiz's) and sends the email, as only it knows the addresses.

/** The team gets at most one such email in this time. */
export const WORK_ALERT_MINUTES = 60;
const ALERT_MS = WORK_ALERT_MINUTES * 60_000;
/** A job starts by the database's clock and the time is checked by the worker's. */
const CLOCK_TOLERANCE_MS = 5 * 60_000;

/** When the team may get the next email. */
async function nextAlertsAt({ em }: TenantContext): Promise<Date> {
  const last = await em.findOne(
    WorkAlert,
    { sentAt: { $ne: null } },
    { orderBy: { sentAt: 'desc' }, refresh: true },
  );
  return new Date((last?.sentAt?.getTime() ?? 0) + ALERT_MS);
}

/** Writes down that new work came, and queues the team's next email. Several jobs may be queued for one. */
export async function addWorkAlert(
  context: TenantContext,
  events: EventBus,
  { courseId, lessonId }: { courseId: string; lessonId: string },
  now: Date = new Date(),
): Promise<void> {
  const { em, tenantId } = context;
  em.create(WorkAlert, { tenantId, courseId, lessonId, createdAt: now, sentAt: null });
  await em.flush();
  const next = await nextAlertsAt(context);
  await events.emit(context, workAlertsDue, {}, next > now ? { startAfter: next } : {});
}

/** How much new work came for a lesson since the last email. */
export interface NewWork {
  courseId: string;
  lessonId: string;
  count: number;
}

/**
 * The job of `workAlertsDue`: hands what is new over to `send`, once in `WORK_ALERT_MINUTES`. Work that came while an
 * email went out finds its job too early, which then queues the next one, so nothing is left behind.
 */
export async function sendWorkAlerts(
  context: TenantContext,
  events: EventBus,
  send: (work: NewWork[]) => Promise<void>,
  now: Date = new Date(),
): Promise<void> {
  const { em, tenantId } = context;
  await em.execute('select pg_advisory_xact_lock(hashtextextended(?, 0))', [
    `work-alerts:${tenantId}`,
  ]);
  const waiting = await em.find(
    WorkAlert,
    { sentAt: null },
    { orderBy: { createdAt: 'asc', id: 'asc' } },
  );
  if (waiting.length === 0) return;
  const next = await nextAlertsAt(context);
  if (next.getTime() > now.getTime() + CLOCK_TOLERANCE_MS) {
    await events.emit(context, workAlertsDue, {}, { startAfter: next });
    return;
  }
  // Those sent before are not needed any more: the new ones say when the last email was.
  await em.nativeDelete(WorkAlert, { sentAt: { $ne: null } });
  for (const alert of waiting) alert.sentAt = now;
  await em.flush();
  await send(
    [...Map.groupBy(waiting, ({ lessonId }) => lessonId)].map(([lessonId, alerts]) => ({
      courseId: alerts[0]?.courseId ?? '',
      lessonId,
      count: alerts.length,
    })),
  );
}

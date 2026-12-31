import type { InferEntity } from '@mikro-orm/core';
import type { EventBus, TenantContext } from '@openeduro/platform';
import { z } from 'zod';
import { FunnelAlert, FunnelNotice } from './entity';
import { isId } from './errors';
import { CLOCK_TOLERANCE_MS, alertsDue, noticeEmailDue } from './events';
import type { NoticeLink } from './rules';

// What funnels tell people and the team (ADR 0054). A step only writes it down and queues its email, in the step's own
// transaction; the app sends the emails, as only it knows the addresses.

const HOUR_MS = 3_600_000;
/** How long the student area shows a notice nobody put away. */
export const NOTICE_DAYS = 30;
/** One person gets at most one email of all the platform's funnels in this time; the rest waits in the student area. */
export const NOTICE_EMAIL_HOURS = 24;
/** The most notices the student area shows at once. */
const NOTICES_SHOWN_MAX = 5;
/** The team gets at most one email in this time, with everything that happened meanwhile. */
export const ALERT_MINUTES = 15;
const ALERT_MS = ALERT_MINUTES * 60_000;
/** The most alerts in one email; the rest waits for the next one. */
export const ALERTS_PER_EMAIL_MAX = 500;

export interface Notice {
  id: string;
  userId: string;
  /** As the creator wrote it; `personalText` puts the person's name in. */
  title: string;
  text: string;
  link: NoticeLink | null;
  button: string;
  createdAt: Date;
}

const noticeOf = (row: InferEntity<typeof FunnelNotice>): Notice => ({
  id: row.id,
  userId: row.userId,
  title: row.title,
  text: row.text,
  link: row.linkKind && row.linkId ? { kind: row.linkKind, id: row.linkId } : null,
  button: row.button,
  createdAt: row.createdAt,
});

/** Tells the person something; under their lock, so two funnels at once never email them twice in a day. */
export async function addNotice(
  context: TenantContext,
  events: EventBus,
  {
    userId,
    title,
    text,
    link,
    button,
    email,
  }: {
    userId: string;
    title: string;
    text: string;
    link: NoticeLink | null;
    button: string;
    /** Whether it may be emailed: the creator wants it and the person agreed. */
    email: boolean;
  },
  now: Date,
): Promise<void> {
  const { em, tenantId } = context;
  const recently = new Date(now.getTime() - NOTICE_EMAIL_HOURS * HOUR_MS);
  const emailed =
    email && (await em.count(FunnelNotice, { userId, emailedAt: { $gt: recently } })) === 0;
  // One step after another happens at the same moment; the times still tell which came first.
  const last = await em.findOne(FunnelNotice, { userId }, { orderBy: { createdAt: 'desc' } });
  const createdAt = new Date(Math.max(now.getTime(), (last?.createdAt.getTime() ?? 0) + 1));
  const notice = em.create(FunnelNotice, {
    tenantId,
    userId,
    title,
    text,
    linkKind: link?.kind ?? null,
    linkId: link?.id ?? null,
    button: link ? button : '',
    createdAt,
    closedAt: null,
    emailedAt: emailed ? now : null,
  });
  await em.flush();
  if (emailed) await events.emit(context, noticeEmailDue, { noticeId: notice.id });
}

/** The notices the student area shows the person, the newest first. */
export async function studentNotices(
  { em }: TenantContext,
  userId: string,
  now: Date = new Date(),
): Promise<Notice[]> {
  const since = new Date(now.getTime() - NOTICE_DAYS * 24 * HOUR_MS);
  const rows = await em.find(
    FunnelNotice,
    { userId: z.uuid().parse(userId), closedAt: null, createdAt: { $gt: since } },
    { orderBy: { createdAt: 'desc', id: 'desc' }, limit: NOTICES_SHOWN_MAX },
  );
  return rows.map(noticeOf);
}

/** The person puts their own notice away. */
export async function closeNotice(
  { em }: TenantContext,
  { userId, noticeId }: { userId: string; noticeId: string },
  now: Date = new Date(),
): Promise<void> {
  if (!isId(noticeId)) return;
  await em.nativeUpdate(FunnelNotice, { id: noticeId, userId, closedAt: null }, { closedAt: now });
}

/** An emailed notice: for the job that sends it, and for the link in it. */
export async function emailedNotice(
  { em }: TenantContext,
  noticeId: string,
): Promise<Notice | null> {
  const row = isId(noticeId)
    ? await em.findOne(FunnelNotice, { id: noticeId, emailedAt: { $ne: null } })
    : null;
  return row && noticeOf(row);
}

/** Every notice of the platform, or of one person, for the export of data. */
export async function exportNotices(
  { em }: TenantContext,
  { userId }: { userId?: string } = {},
): Promise<(Notice & { closedAt: Date | null; emailedAt: Date | null })[]> {
  const rows = await em.find(
    FunnelNotice,
    userId === undefined ? {} : { userId: z.uuid().parse(userId) },
    { orderBy: { createdAt: 'asc', id: 'asc' } },
  );
  return rows.map((row) => ({
    ...noticeOf(row),
    closedAt: row.closedAt ?? null,
    emailedAt: row.emailedAt ?? null,
  }));
}

/** What the team was or will be told about people, for the export of data. Told ones go with the next email. */
export async function exportAlerts(
  { em }: TenantContext,
  { userId }: { userId?: string } = {},
): Promise<{ userId: string; text: string; createdAt: Date; sentAt: Date | null }[]> {
  const rows = await em.find(
    FunnelAlert,
    userId === undefined ? {} : { userId: z.uuid().parse(userId) },
    { orderBy: { createdAt: 'asc', id: 'asc' } },
  );
  return rows.map((row) => ({
    userId: row.userId,
    text: row.text,
    createdAt: row.createdAt,
    sentAt: row.sentAt ?? null,
  }));
}

// ---- The team --------------------------------------------------------------------------------------------------

/** When the team may get the next email. */
async function nextAlertsAt({ em }: TenantContext): Promise<Date> {
  const last = await em.findOne(
    FunnelAlert,
    { sentAt: { $ne: null } },
    { orderBy: { sentAt: 'desc' }, refresh: true },
  );
  return new Date((last?.sentAt?.getTime() ?? 0) + ALERT_MS);
}

/** Writes down what the team is to know, and queues their next email. Several jobs may be queued for one. */
export async function addAlert(
  context: TenantContext,
  events: EventBus,
  { userId, text }: { userId: string; text: string },
  now: Date,
): Promise<void> {
  const { em, tenantId } = context;
  em.create(FunnelAlert, { tenantId, userId, text, createdAt: now, sentAt: null });
  await em.flush();
  const next = await nextAlertsAt(context);
  await events.emit(context, alertsDue, {}, next > now ? { startAfter: next } : {});
}

/**
 * The job of `alertsDue`: hands what waits over to `send`, once in `ALERT_MINUTES`. An alert written while
 * an email goes out finds its job too early, which then queues the next one, so nothing is left behind.
 */
export async function sendAlerts(
  context: TenantContext,
  events: EventBus,
  send: (alerts: { userId: string; text: string }[]) => Promise<void>,
  now: Date = new Date(),
): Promise<void> {
  const { em, tenantId } = context;
  await em.execute('select pg_advisory_xact_lock(hashtextextended(?, 0))', [
    `funnel-alerts:${tenantId}`,
  ]);
  const waiting = await em.find(
    FunnelAlert,
    { sentAt: null },
    { orderBy: { createdAt: 'asc', id: 'asc' }, limit: ALERTS_PER_EMAIL_MAX },
  );
  if (waiting.length === 0) return;
  const next = await nextAlertsAt(context);
  if (next.getTime() > now.getTime() + CLOCK_TOLERANCE_MS) {
    await events.emit(context, alertsDue, {}, { startAfter: next });
    return;
  }
  // Those sent before are not needed any more: the new ones say when the last email was.
  await em.nativeDelete(FunnelAlert, { sentAt: { $ne: null } });
  for (const alert of waiting) alert.sentAt = now;
  await em.flush();
  if (waiting.length === ALERTS_PER_EMAIL_MAX) {
    await events.emit(context, alertsDue, {}, { startAfter: new Date(now.getTime() + ALERT_MS) });
  }
  await send(waiting.map(({ userId, text }) => ({ userId, text })));
}

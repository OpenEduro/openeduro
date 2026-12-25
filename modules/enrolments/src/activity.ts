import { randomUUID } from 'node:crypto';
import { raw } from '@mikro-orm/core';
import type { TenantContext } from '@openeduro/platform';
import { z } from 'zod';
import { Enrolment, StudentActivity } from './entity';
import { monthOf } from './rules';
import { MONTH_SCHEMA } from './schemas';

const USER_ID = z.uuid();

const USER_IDS = z.array(z.uuid());

/**
 * Marks the student active on the platform in the UTC month of `now` (once a month, however often) and keeps the
 * latest visit, also when visits are recorded out of order.
 */
export async function recordActivity(
  { em, tenantId }: TenantContext,
  userId: string,
  now: Date = new Date(),
): Promise<void> {
  await em
    .createQueryBuilder(StudentActivity)
    .insert({
      id: randomUUID(),
      tenantId,
      userId: USER_ID.parse(userId),
      month: monthOf(now),
      lastSeenAt: now,
    })
    .onConflict(['tenantId', 'userId', 'month'])
    .merge({
      lastSeenAt: raw('greatest("student_activity"."last_seen_at", excluded."last_seen_at")'),
    })
    .execute();
}

/** How many students used the platform in `month` (`YYYY-MM`, UTC): what a hosted edition counts (ADR 0018). */
export async function activeStudents({ em }: TenantContext, month: string): Promise<number> {
  return em.count(StudentActivity, { month: MONTH_SCHEMA.parse(month) });
}

/** Who used the platform in `month` (`YYYY-MM`, UTC): the students `activeStudents` counts. */
export async function activeStudentIds({ em }: TenantContext, month: string): Promise<string[]> {
  const rows = await em.find(
    StudentActivity,
    { month: MONTH_SCHEMA.parse(month) },
    { fields: ['userId'] },
  );
  return rows.map((row) => row.userId);
}

/**
 * When each of these students last used the student area; those who never did are left out. Activity recorded before
 * visits had a date counts by the last learning step (ADR 0038).
 */
export async function lastSeen(
  { em }: TenantContext,
  userIds: readonly string[],
): Promise<Map<string, Date>> {
  const ids = USER_IDS.parse(userIds);
  const seen = new Map<string, Date>();
  if (ids.length === 0) return seen;
  const keep = (userId: string, at: Date | null | undefined) => {
    const known = seen.get(userId);
    if (at && (!known || at > known)) seen.set(userId, at);
  };
  const visits = await em.find(StudentActivity, {
    userId: { $in: ids },
    lastSeenAt: { $ne: null },
  });
  for (const visit of visits) keep(visit.userId, visit.lastSeenAt);
  const learning = await em.find(
    Enrolment,
    { userId: { $in: ids }, lastActivityAt: { $ne: null } },
    { fields: ['userId', 'lastActivityAt'] },
  );
  for (const enrolment of learning) keep(enrolment.userId, enrolment.lastActivityAt);
  return seen;
}

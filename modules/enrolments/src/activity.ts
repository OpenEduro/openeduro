import { randomUUID } from 'node:crypto';
import type { TenantContext } from '@openeduro/platform';
import { z } from 'zod';
import { StudentActivity } from './entity';
import { monthOf } from './rules';
import { MONTH_SCHEMA } from './schemas';

const USER_ID = z.uuid();

/** Marks the student active on the platform in the UTC month of `now`; once a month, however often. */
export async function recordActivity(
  { em, tenantId }: TenantContext,
  userId: string,
  now: Date = new Date(),
): Promise<void> {
  await em
    .createQueryBuilder(StudentActivity)
    .insert({ id: randomUUID(), tenantId, userId: USER_ID.parse(userId), month: monthOf(now) })
    .onConflict(['tenantId', 'userId', 'month'])
    .ignore()
    .execute();
}

/** How many students used the platform in `month` (`YYYY-MM`, UTC): what a hosted edition counts (ADR 0018). */
export async function activeStudents({ em }: TenantContext, month: string): Promise<number> {
  return em.count(StudentActivity, { month: MONTH_SCHEMA.parse(month) });
}

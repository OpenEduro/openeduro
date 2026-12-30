import type { TenantContext } from '@openeduro/platform';

/** One person's ways through the funnels change one after another, until their transactions end. */
export async function lockPerson({ em, tenantId }: TenantContext, userId: string): Promise<void> {
  await em.execute('select pg_advisory_xact_lock(hashtextextended(?, 0))', [
    `funnels:${tenantId}:${userId}`,
  ]);
}

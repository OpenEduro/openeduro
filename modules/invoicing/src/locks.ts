import type { TenantContext } from '@openeduro/platform';

/**
 * One order's documents change one transaction at a time (until it ends): queueing a document, each step's claim and
 * record, a retry. A correction then never reads its invoice as it was before a step that just issued or failed it.
 */
export async function lockOrder({ em, tenantId }: TenantContext, orderId: string): Promise<void> {
  await em.execute('select pg_advisory_xact_lock(hashtextextended(?, 0))', [
    `invoicing-order:${tenantId}:${orderId}`,
  ]);
}

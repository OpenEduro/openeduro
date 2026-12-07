import { TransactionPropagation } from '@mikro-orm/core';
import type { TenantContext } from '@openeduro/platform';

/**
 * Opens a new short transaction of the platform each time it is called, e.g. `withTenant(orm, tenantId, …)`. Module
 * functions that call an invoicing service take it instead of a context, so no transaction is open while the service
 * answers (ADR 0033).
 */
export type TenantTransactions = <T>(work: (context: TenantContext) => Promise<T>) => Promise<T>;

/**
 * Transactions of the context's platform, each new and committed on its own (MikroORM's `REQUIRES_NEW`), whatever the
 * context's transaction does next. A job's step at a service runs in them: its claim is committed before the service
 * is called and its answer after, while the worker's own transaction of the job stays untouched (no lock, no write).
 * They keep the tenant filter and the RLS session (role and tenant) of the context's EntityManager.
 */
export function ownTransactions(context: TenantContext): TenantTransactions {
  return (work) =>
    context.em.transactional((em) => work({ em, tenantId: context.tenantId }), {
      propagation: TransactionPropagation.REQUIRES_NEW,
      clear: true,
    });
}

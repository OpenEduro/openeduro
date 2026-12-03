import type { PgBoss } from 'pg-boss';
import type { EventDef, EventInput, EventPayload } from './events';
import { startJobQueue, transactionDatabase } from './jobs';
import type { TenantContext } from './module';
import type { Registry } from './registry';

export interface EventBus {
  /** Validates the payload, runs `sync` listeners and queues `job` listeners, all in the caller's transaction. */
  emit<TEvent extends EventDef>(
    context: TenantContext,
    event: TEvent,
    payload: EventInput<TEvent>,
    options?: EmitOptions,
  ): Promise<void>;
  close(): Promise<void>;
}

export interface EmitOptions {
  /** `job` listeners run no earlier than this (e.g. a deletion due in 30 days); `sync` listeners run now. */
  startAfter?: Date;
}

/**
 * Job payload as stored in pg-boss: the tenant and the validated event payload. The `pgboss` schema has no tenant
 * RLS, so event payloads carry ids only, never personal data (ADR 0010).
 */
export interface JobData {
  tenantId: string;
  payload: unknown;
}

/** The tenant of the open `withTenant()` transaction, so a caller cannot queue work for another tenant. */
function assertTransactionTenant(context: TenantContext): void {
  if (!context.em.isInTransaction()) {
    throw new Error(
      'Emit events inside withTenant(): an event and its effects commit or roll back together',
    );
  }
  const transactionTenant = context.em.getFilterParams<{ tenantId?: string }>('tenant').tenantId;
  if (transactionTenant !== context.tenantId) {
    throw new Error("The event's tenant is not the tenant of the withTenant() transaction");
  }
}

export async function createEventBus({
  registry,
  databaseUrl,
}: {
  registry: Registry;
  /** Application role connection (DATABASE_URL). */
  databaseUrl: string;
}): Promise<EventBus> {
  const boss: PgBoss | undefined =
    registry.jobQueues.length > 0 ? await startJobQueue(databaseUrl) : undefined;

  async function emit<TEvent extends EventDef>(
    context: TenantContext,
    event: TEvent,
    payload: EventInput<TEvent>,
    options: EmitOptions = {},
  ): Promise<void> {
    assertTransactionTenant(context);
    if (registry.eventDefinition(event.name) !== event) {
      throw new Error(
        `"${event.name}" is not the registered definition of an installed module's event`,
      );
    }
    // zod types `parse` on a generic schema as unknown; the schema is TEvent['schema'], so this is its output.
    const parsed = event.schema.parse(payload) as EventPayload<TEvent>;
    for (const { listener, queue } of registry.listenersOf(event.name)) {
      if (listener.delivery === 'sync') {
        await listener.handle(parsed, context);
        continue;
      }
      if (!boss || !queue) throw new Error(`No job queue for "${event.name}"`);
      const data: JobData = { tenantId: context.tenantId, payload: parsed };
      const jobId = await boss.send(queue, data, {
        db: transactionDatabase(context.em),
        retryLimit: listener.job.retryLimit,
        retryDelay: listener.job.retryDelaySeconds,
        retryBackoff: listener.job.retryBackoff,
        ...(options.startAfter ? { startAfter: options.startAfter } : {}),
      });
      if (!jobId) throw new Error(`The job queue refused the job for "${queue}"`);
    }
  }

  return {
    emit,
    async close() {
      await boss?.stop({ graceful: false });
    },
  };
}

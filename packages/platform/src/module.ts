import type { EntitySchema, MigrationObject } from '@mikro-orm/core';
import type { EntityManager } from '@mikro-orm/postgresql';
import type { EventDef, EventPayload } from './events';
import type { ModuleSearch } from './search';
import type { UsageLimits } from './usage-limits';

/** What a listener gets: the tenant's entity manager (inside its transaction) and the tenant id. */
export interface TenantContext {
  em: EntityManager;
  tenantId: string;
}

/**
 * The context's tenant must be the tenant of the open `withTenant()` transaction, so no work is done (or counted) for
 * another tenant than the one RLS lets the transaction see. `action` and `reason` complete the message for a call made
 * outside a transaction.
 */
export function assertTransactionTenant(
  context: TenantContext,
  action: string,
  reason: string,
): void {
  if (!context.em.isInTransaction()) throw new Error(`${action} inside withTenant(): ${reason}`);
  const transactionTenant = context.em.getFilterParams<{ tenantId?: string }>('tenant').tenantId;
  if (transactionTenant !== context.tenantId) {
    throw new Error("The context's tenant is not the tenant of the withTenant() transaction");
  }
}

/**
 * `sync`: runs in the emitting transaction, so it commits or rolls back with it.
 * `job`: queued in the emitting transaction and run later by the worker, with retries.
 */
export type Delivery = 'sync' | 'job';

export interface JobOptions {
  /** How many times a failing job is retried (default 3). */
  retryLimit?: number;
  /** Delay before the first retry (default 5 seconds). */
  retryDelaySeconds?: number;
  /** Whether the delay doubles on each attempt (default true); off for jobs that retry on a fixed rhythm. */
  retryBackoff?: boolean;
}

export interface Listener<TEvent extends EventDef = EventDef> {
  event: TEvent;
  delivery: Delivery;
  job: Required<JobOptions>;
  // Method syntax on purpose: a listener for one specific event must fit in a list of listeners.
  handle(payload: EventPayload<TEvent>, context: TenantContext): Promise<void>;
}

export function on<TEvent extends EventDef>(
  event: TEvent,
  delivery: Delivery,
  handle: (payload: EventPayload<TEvent>, context: TenantContext) => Promise<void>,
  { retryLimit = 3, retryDelaySeconds = 5, retryBackoff = true }: JobOptions = {},
): Listener<TEvent> {
  return { event, delivery, job: { retryLimit, retryDelaySeconds, retryBackoff }, handle };
}

/** Default i18n messages of a module, in next-intl's JSON format (PLAN item 1.4). */
export type Messages = Record<string, unknown>;

export interface ModuleInput {
  id: string;
  version: string;
  dependsOn?: string[];
  entities?: EntitySchema[];
  migrations?: MigrationObject[];
  emits?: EventDef[];
  listens?: Listener[];
  messages?: { pl: Messages; en: Messages };
  /** Only a hosted edition's module sets this; the open-source app has no limits (ADR 0018). */
  usageLimits?: UsageLimits;
  /** The module's part of the panel search (ADR 0023). */
  search?: ModuleSearch;
}

/** A module's public registration (ADR 0005, ADR 0010). Routes, admin pages, settings and permissions come later. */
export interface ModuleDefinition extends Required<
  Omit<ModuleInput, 'messages' | 'usageLimits' | 'search'>
> {
  messages?: ModuleInput['messages'];
  usageLimits?: UsageLimits;
  search?: ModuleSearch;
}

const MODULE_ID = /^[a-z][a-z0-9-]*$/;
const VERSION = /^\d+\.\d+\.\d+$/;

/** A module may be plain JavaScript: a misconfigured hook must fail at once, not be quietly ignored. */
function assertFunction<T>(moduleId: string, name: string, hook: T): T {
  if (typeof hook !== 'function') {
    throw new TypeError(`The ${name} of module "${moduleId}" must be a function`);
  }
  return hook;
}

export function defineModule(input: ModuleInput): ModuleDefinition {
  if (!MODULE_ID.test(input.id)) {
    throw new TypeError(
      `Invalid module id "${input.id}": use lowercase letters, digits and dashes`,
    );
  }
  if (!VERSION.test(input.version)) {
    throw new TypeError(`Module "${input.id}" needs a version like 1.0.0`);
  }
  const emits = input.emits ?? [];
  const stray = emits.find((event) => !event.name.startsWith(`${input.id}.`));
  if (stray) {
    throw new TypeError(
      `Event "${stray.name}" of module "${input.id}" must start with "${input.id}."`,
    );
  }
  return {
    id: input.id,
    version: input.version,
    dependsOn: input.dependsOn ?? [],
    entities: input.entities ?? [],
    migrations: input.migrations ?? [],
    emits,
    listens: input.listens ?? [],
    ...(input.messages ? { messages: input.messages } : {}),
    ...(input.usageLimits !== undefined
      ? { usageLimits: assertFunction(input.id, 'usageLimits', input.usageLimits) }
      : {}),
    ...(input.search !== undefined
      ? { search: assertFunction(input.id, 'search', input.search) }
      : {}),
  };
}

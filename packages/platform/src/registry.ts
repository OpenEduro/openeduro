import type { EntitySchema, MigrationObject } from '@mikro-orm/core';
import { coreMigrations } from '@openeduro/db';
import type { EventDef } from './events';
import type { Listener, Messages, ModuleDefinition } from './module';
import type { UsageLimits } from './usage-limits';

export interface RegisteredListener {
  moduleId: string;
  listener: Listener;
  /** pg-boss queue of a `job` listener: "<listening module>/<event name>". */
  queue?: string;
}

export interface Registry {
  /** Modules in dependency order. */
  readonly modules: readonly ModuleDefinition[];
  readonly entities: readonly EntitySchema[];
  /** Module migrations in dependency order (core migrations run before them). */
  readonly migrations: readonly MigrationObject[];
  readonly jobQueues: readonly string[];
  /** The registered definition of an event, i.e. the object its emitting module declared. */
  eventDefinition(name: string): EventDef | undefined;
  listenersOf(eventName: string): readonly RegisteredListener[];
  jobListener(queue: string): RegisteredListener | undefined;
  /** Default messages per module id, for next-intl namespaces. */
  messages(locale: 'pl' | 'en'): Record<string, Messages>;
  /** A hosted edition's limits; undefined in the open-source app, which is never limited (ADR 0018). */
  readonly usageLimits: UsageLimits | undefined;
}

export function jobQueueName(moduleId: string, eventName: string): string {
  return `${moduleId}/${eventName}`;
}

function inDependencyOrder(modules: readonly ModuleDefinition[]): ModuleDefinition[] {
  const byId = new Map<string, ModuleDefinition>();
  for (const module of modules) {
    if (byId.has(module.id)) throw new Error(`Registry: duplicate module id "${module.id}"`);
    byId.set(module.id, module);
  }
  const ordered: ModuleDefinition[] = [];
  const state = new Map<string, 'visiting' | 'done'>();
  const visit = (module: ModuleDefinition, path: string[]): void => {
    if (state.get(module.id) === 'done') return;
    if (state.get(module.id) === 'visiting') {
      const cycle = [...path.slice(path.indexOf(module.id)), module.id];
      throw new Error(`Registry: dependency cycle ${cycle.join(' -> ')}`);
    }
    state.set(module.id, 'visiting');
    for (const dependency of module.dependsOn) {
      const target = byId.get(dependency);
      if (!target) {
        throw new Error(
          `Registry: "${module.id}" depends on "${dependency}", which is not installed`,
        );
      }
      visit(target, [...path, module.id]);
    }
    state.set(module.id, 'done');
    ordered.push(module);
  };
  for (const module of modules) visit(module, []);
  return ordered;
}

function assertUnique(values: readonly string[], what: string): void {
  const seen = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) throw new Error(`Registry: duplicate ${what} "${value}"`);
    seen.add(value);
  }
}

function indexEvents(
  ordered: readonly ModuleDefinition[],
): Map<string, { event: EventDef; owner: string }> {
  assertUnique(
    ordered.flatMap((m) => m.emits.map((e) => e.name)),
    'event',
  );
  return new Map(
    ordered.flatMap((m) => m.emits.map((event) => [event.name, { event, owner: m.id }] as const)),
  );
}

function indexListeners(
  ordered: readonly ModuleDefinition[],
  events: Map<string, { event: EventDef; owner: string }>,
): RegisteredListener[] {
  const listeners: RegisteredListener[] = [];
  for (const module of ordered) {
    for (const listener of module.listens) {
      const emitted = events.get(listener.event.name);
      if (!emitted) throw new Error(`Registry: no installed module emits "${listener.event.name}"`);
      if (emitted.event !== listener.event) {
        throw new Error(
          `Registry: "${module.id}" listens to a copy of "${listener.event.name}"; import the emitting module's definition`,
        );
      }
      if (emitted.owner !== module.id && !module.dependsOn.includes(emitted.owner)) {
        throw new Error(
          `Registry: "${module.id}" listens to "${listener.event.name}" and must depend on "${emitted.owner}"`,
        );
      }
      listeners.push({
        moduleId: module.id,
        listener,
        ...(listener.delivery === 'job'
          ? { queue: jobQueueName(module.id, listener.event.name) }
          : {}),
      });
    }
  }
  return listeners;
}

/** Two sources of limits could disagree about the same plan, so only one module may provide them. */
function usageLimitsOf(ordered: readonly ModuleDefinition[]): UsageLimits | undefined {
  const providers = ordered.filter((m) => m.usageLimits);
  if (providers.length > 1) {
    throw new Error(
      `Registry: usage limits come from one module, not ${providers.map((m) => `"${m.id}"`).join(' and ')}`,
    );
  }
  return providers[0]?.usageLimits;
}

/** Validates the installed modules and indexes what they contribute (ADR 0010). */
export function createRegistry(modules: readonly ModuleDefinition[]): Registry {
  const ordered = inDependencyOrder(modules);
  assertUnique(
    [...coreMigrations, ...ordered.flatMap((m) => m.migrations)].map((m) => m.name),
    'migration',
  );
  const events = indexEvents(ordered);
  const listeners = indexListeners(ordered, events);
  const jobQueues = listeners.flatMap((entry) => (entry.queue ? [entry.queue] : []));
  assertUnique(jobQueues, 'job queue (one job listener per module and event)');
  const usageLimits = usageLimitsOf(ordered);

  const byEvent = new Map<string, RegisteredListener[]>();
  for (const entry of listeners) {
    const name = entry.listener.event.name;
    byEvent.set(name, [...(byEvent.get(name) ?? []), entry]);
  }
  const byQueue = new Map(
    listeners.flatMap((entry) => (entry.queue ? [[entry.queue, entry] as const] : [])),
  );

  return {
    modules: ordered,
    entities: ordered.flatMap((m) => m.entities),
    migrations: ordered.flatMap((m) => m.migrations),
    jobQueues,
    eventDefinition: (name) => events.get(name)?.event,
    listenersOf: (eventName) => byEvent.get(eventName) ?? [],
    jobListener: (queue) => byQueue.get(queue),
    messages: (locale) =>
      Object.fromEntries(ordered.flatMap((m) => (m.messages ? [[m.id, m.messages[locale]]] : []))),
    usageLimits,
  };
}

import type { z } from 'zod';

/** A typed event: its name ("module.event-name") and the zod schema of its payload (ADR 0010). */
export interface EventDef<TName extends string = string, TSchema extends z.ZodType = z.ZodType> {
  readonly name: TName;
  readonly schema: TSchema;
}

/** What listeners receive: the payload after validation. */
export type EventPayload<TEvent extends EventDef> = z.infer<TEvent['schema']>;

/** What emitters pass: the payload before validation (defaults and coercions not yet applied). */
export type EventInput<TEvent extends EventDef> = z.input<TEvent['schema']>;

const EVENT_NAME = /^[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$/;

export function defineEvent<TName extends string, TSchema extends z.ZodType>(
  name: TName,
  schema: TSchema,
): EventDef<TName, TSchema> {
  if (!EVENT_NAME.test(name)) {
    throw new TypeError(`Event name "${name}" must look like "module.event-name"`);
  }
  return { name, schema };
}

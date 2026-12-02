/** Messages in next-intl's nested JSON format. */
export interface Messages {
  [key: string]: string | Messages;
}

export interface MessageOverrideValue {
  namespace: string;
  /** Dot path inside the namespace, e.g. "home.title". */
  key: string;
  value: string;
}

/** Keys that would reach an object's prototype; message files never need them. */
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function isMessages(value: unknown): value is Messages {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function deepMerge(base: Messages, top: Messages): Messages {
  const result: Messages = { ...base };
  for (const [key, value] of Object.entries(top)) {
    if (UNSAFE_KEYS.has(key)) continue;
    const current = result[key];
    result[key] = isMessages(current) && isMessages(value) ? deepMerge(current, value) : value;
  }
  return result;
}

/** Returns a copy of `messages` with `value` at the dot `path`. */
export function setPath(messages: Messages, path: readonly string[], value: string): Messages {
  const [head, ...rest] = path;
  if (head === undefined || UNSAFE_KEYS.has(head)) return messages;
  if (rest.length === 0) return { ...messages, [head]: value };
  const child = messages[head];
  return { ...messages, [head]: setPath(isMessages(child) ? child : {}, rest, value) };
}

/**
 * The messages for one request (ADR 0011): the default language as the base, the requested language on top, and
 * the tenant's overrides for the requested language on top of both. Inputs are not changed.
 */
export function messagesFor({
  defaults,
  requested,
  overrides,
}: {
  defaults: Messages;
  requested: Messages;
  overrides: readonly MessageOverrideValue[];
}): Messages {
  return overrides.reduce(
    (messages, { namespace, key, value }) =>
      setPath(messages, [namespace, ...key.split('.')], value),
    deepMerge(defaults, requested),
  );
}

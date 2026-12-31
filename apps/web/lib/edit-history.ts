// Undo and redo of the funnel editor (ADR 0050): whole values, as each change makes a new one.

export interface History<T> {
  past: readonly T[];
  present: T;
  future: readonly T[];
  /** What the last change was about; the next one about the same joins it. */
  key: string | null;
}

/** The most steps back that are kept. */
export const HISTORY_MAX = 100;

export const historyOf = <T>(present: T): History<T> => ({
  past: [],
  present,
  future: [],
  key: null,
});

/** A change. Changes in a row with the same `key` (typing in one field) are undone together. */
export function record<T>(history: History<T>, next: T, key: string | null = null): History<T> {
  if (next === history.present) return history;
  const joins = key !== null && key === history.key;
  return {
    past: joins ? history.past : [...history.past, history.present].slice(-HISTORY_MAX),
    present: next,
    future: [],
    key,
  };
}

export function undo<T>(history: History<T>): History<T> {
  const present = history.past.at(-1);
  if (present === undefined) return history;
  return {
    past: history.past.slice(0, -1),
    present,
    future: [history.present, ...history.future],
    key: null,
  };
}

export function redo<T>(history: History<T>): History<T> {
  const [present, ...future] = history.future;
  if (present === undefined) return history;
  return { past: [...history.past, history.present], present, future, key: null };
}

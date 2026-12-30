'use client';

import { useSyncExternalStore } from 'react';
import { mapBlocks } from '@openeduro/page-document/walk';

/**
 * A change still in progress (a colour being picked, CSS being typed): the preview's stylesheet shows it at once,
 * without changing the page in Puck, which redraws the whole editor and preview on every change. The page itself
 * changes once, when the value is chosen (the developer saw lag while picking a colour, B3).
 */
export type LivePatch = (data: unknown) => unknown;

let current: LivePatch | null = null;
const listeners = new Set<() => void>();

export function setLivePatch(next: LivePatch | null): void {
  if (next === current) return;
  current = next;
  for (const listener of listeners) listener();
}

/** Ends a preview only if it is still the one given: another field's preview is left alone. */
export function clearLivePatch(own: LivePatch | null): void {
  if (own !== null && current === own) setLivePatch(null);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** The change being previewed, if any; only the preview's stylesheet listens. */
export function useLivePatch(): LivePatch | null {
  return useSyncExternalStore(
    subscribe,
    () => current,
    () => null,
  );
}

/** A preview of some of one block's props. */
export const blockPatch =
  (id: string, props: Record<string, unknown>): LivePatch =>
  (data) =>
    mapBlocks(data, (block) =>
      block.props.id === id ? { ...block.props, ...props } : block.props,
    );

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A preview of some of the page's own props (its classes, its CSS). */
export const rootPatch =
  (props: Record<string, unknown>): LivePatch =>
  (data) => {
    if (!isRecord(data)) return data;
    const root = isRecord(data.root) ? data.root : {};
    const rootProps = isRecord(root.props) ? root.props : {};
    return { ...data, root: { ...root, props: { ...rootProps, ...props } } };
  };

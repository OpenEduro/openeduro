'use client';

import { useSyncExternalStore } from 'react';
import type { Styles } from '../../../../lib/page-styles/model';

/**
 * A block's styles while a value is still moving (a colour being picked): the preview's stylesheet shows them at
 * once, without changing the page in Puck, which redraws the whole editor and preview on every change. The page
 * itself changes once, when the value is chosen (the developer saw lag while picking a colour).
 */
export interface LiveStyles {
  id: string;
  styles: Styles;
}

let current: LiveStyles | null = null;
const listeners = new Set<() => void>();

export function setLiveStyles(next: LiveStyles | null): void {
  if (next === current) return;
  current = next;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** The styles being previewed, if any; only the preview's stylesheet listens. */
export function useLiveStyles(): LiveStyles | null {
  return useSyncExternalStore(
    subscribe,
    () => current,
    () => null,
  );
}

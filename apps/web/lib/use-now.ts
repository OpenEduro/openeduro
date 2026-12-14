'use client';

import { useEffect, useState } from 'react';

/** How often a screen's "now" moves on: countdowns and "ended" badges are to the minute. */
const TICK_MS = 60_000;

/**
 * The time a client screen judges by, in milliseconds. It starts at the server's render time, so the server's HTML and
 * the first client render agree (no hydration mismatch), then follows the clock each minute while the page is open,
 * and jumps to a newer server time when the page is refreshed.
 */
export function useNow(serverNow: string): number {
  const [ticked, setTicked] = useState(() => Date.parse(serverNow));
  useEffect(() => {
    const timer = setInterval(() => setTicked(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, []);
  // A refresh renders on the server again: its newer time counts at once (e.g. access just taken back has ended).
  return Math.max(ticked, Date.parse(serverNow));
}

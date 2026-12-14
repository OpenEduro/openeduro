'use client';

import { useEffect, useState } from 'react';

/** How often a screen's "now" moves on: countdowns and "ended" badges are to the minute. */
const TICK_MS = 60_000;

/**
 * The time a client screen judges by, in milliseconds. It starts at the server's render time, so the server's HTML and
 * the first client render agree (no hydration mismatch), then follows the clock each minute while the page is open.
 */
export function useNow(serverNow: string): number {
  const [now, setNow] = useState(() => Date.parse(serverNow));
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, []);
  return now;
}

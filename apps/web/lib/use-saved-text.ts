// Browser only: "Zapisano 12 s temu" of the full-screen editors.
import { useLocale } from 'next-intl';
import { useEffect, useState } from 'react';
import { savedAgo } from './page-forms';

/** How often the text is brought up to date. */
const CLOCK_MS = 10_000;

/**
 * How long ago the draft was saved, kept up to date; null before its first save. Also null until the editor runs in the
 * browser: the server's clock is not the browser's, so the page as the server rendered it shows no time.
 */
export function useSavedText(savedAt: Date | null): string | null {
  const locale = useLocale();
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    const tick = () => setNow(new Date());
    tick();
    const clock = setInterval(tick, CLOCK_MS);
    return () => clearInterval(clock);
  }, []);
  if (!savedAt || !now) return null;
  const { value, unit } = savedAgo(savedAt, now > savedAt ? now : savedAt);
  return new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style: 'short' }).format(
    value,
    unit,
  );
}

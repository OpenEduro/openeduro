'use client';

import { useFormatter, useTranslations } from 'next-intl';
import { activityLabel } from '../../../../../lib/student-forms';

/** "dziś", "wczoraj", a day, or "jeszcze nie", by the platform's calendar. */
export function useSeenLabel(now: string, timeZone: string): (lastSeen: string | null) => string {
  const t = useTranslations('web.people.seen');
  const format = useFormatter();
  return (lastSeen) => {
    const label = activityLabel(lastSeen ? new Date(lastSeen) : null, new Date(now), timeZone);
    if (label.kind === 'none') return t('never');
    if (label.kind !== 'date') return t(label.kind);
    return format.dateTime(label.at, {
      day: '2-digit',
      month: '2-digit',
      ...(label.thisYear ? {} : { year: 'numeric' }),
      timeZone,
    });
  };
}

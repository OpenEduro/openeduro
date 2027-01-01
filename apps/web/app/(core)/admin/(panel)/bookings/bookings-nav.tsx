import { Button, cn, Link } from '@openeduro/ui';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { AVAILABILITY_PATH, BOOKINGS_PATH } from '../../../../../lib/booking-forms';

const SECTIONS = { bookings: BOOKINGS_PATH, availability: AVAILABILITY_PATH } as const;

/** The head of mockups Bookings and Availability: the title, the platform's time zone and the two sections. */
export async function BookingsHeader({
  section,
  subtitle,
  action,
}: {
  section: keyof typeof SECTIONS;
  subtitle: string;
  action?: ReactNode;
}) {
  const t = await getTranslations('web.bookings');
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold">{t('title')}</h1>
          <p className="text-text-secondary">{subtitle}</p>
        </div>
        {action}
      </div>
      <nav aria-label={t('sections.label')}>
        <ul className="flex flex-wrap gap-1 border-b border-border">
          {(Object.keys(SECTIONS) as (keyof typeof SECTIONS)[]).map((each) => (
            <li key={each}>
              <Link
                href={SECTIONS[each]}
                aria-current={each === section ? 'page' : undefined}
                className={cn(
                  '-mb-px block rounded-t-md border-b-2 px-4 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
                  each === section
                    ? 'border-primary text-primary'
                    : 'border-transparent text-text-secondary hover:text-text-primary',
                )}
              >
                {t(`sections.${each}`)}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}

/** "Ustaw dostępność": where the creator goes while nobody can book anything yet. */
export async function SetAvailability() {
  const t = await getTranslations('web.bookings');
  return (
    <Button asChild>
      <Link href={AVAILABILITY_PATH}>{t('list.setUp')}</Link>
    </Button>
  );
}

import { cn, Link } from '@openeduro/ui';
import { BookOpen, CalendarClock, Receipt, Settings } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { STUDENT_BOOKINGS_PATH } from '../../../lib/booking-forms';
import { showsMeetings } from '../../../lib/meetings';
import { currentSession } from '../../../lib/session';
import type { StudentPlatform } from '../../../lib/student-platform';
import { AccountMenu } from './account-menu';
import { BrandMark } from './brand-mark';
import { LegalNav } from './legal-nav';

const focusRing =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

export type StudentSection = 'courses' | 'meetings' | 'purchases' | 'account';

const SECTIONS = [
  { id: 'courses', href: '/learn', Icon: BookOpen },
  { id: 'meetings', href: STUDENT_BOOKINGS_PATH, Icon: CalendarClock },
  { id: 'purchases', href: '/learn/purchases', Icon: Receipt },
  { id: 'account', href: '/learn/account', Icon: Settings },
] as const;

/**
 * The student area's frame (mockups StudentHome, StudentHomeMobile, LessonMobile): the platform's mark and name, and
 * the account; beside the page a menu of courses, meetings (where there are any, ADR 0058), purchases and the account
 * (ADR 0041), at the bottom on narrow screens. The search, the notifications and the community come with their phases. `section` marks the menu's page
 * shown; `wide` leaves the menu out and makes room for the lesson's program.
 */
export async function StudentShell({
  area,
  user,
  section,
  wide = false,
  children,
}: {
  area: StudentPlatform;
  user: { name: string; email: string };
  section?: StudentSection;
  wide?: boolean;
  children: ReactNode;
}) {
  const t = await getTranslations('web.learn.nav');
  const session = await currentSession();
  const meetings =
    section === 'meetings' ||
    (session !== null && (await showsMeetings(area.platform.id, session.user.id)));
  const sections = SECTIONS.filter(({ id }) => id !== 'meetings' || meetings);
  return (
    <div className="flex min-h-screen flex-col bg-surface">
      {/* Above a lesson's content, whatever its creator's CSS does (ADR 0031, student-area.css). */}
      <header className="relative z-1 flex h-16 shrink-0 items-center gap-4 border-b border-border bg-surface px-4 sm:px-6">
        <Link
          href="/learn"
          className={`flex min-w-0 items-center gap-2.5 rounded-md text-text-secondary ${focusRing}`}
        >
          <BrandMark name={area.platform.name} logoUrl={area.logoUrl} className="size-8" />
          <span className="truncate text-lg font-medium">{area.platform.name}</span>
        </Link>
        <div className="ml-auto hidden sm:block">
          <AccountMenu name={user.name} email={user.email} />
        </div>
      </header>
      <div className={cn('mx-auto flex w-full flex-1', wide ? 'max-w-6xl' : 'max-w-7xl')}>
        {wide ? null : (
          <nav
            aria-label={t('label')}
            className="hidden w-56 shrink-0 flex-col gap-1 border-r border-border px-3 py-6 sm:flex"
          >
            {sections.map(({ id, href, Icon }) => (
              <Link
                key={id}
                href={href}
                aria-current={section === id ? 'page' : undefined}
                className={cn(
                  'flex items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium',
                  focusRing,
                  section === id
                    ? 'bg-accent text-accent-foreground'
                    : 'text-text-secondary hover:bg-surface-muted',
                )}
              >
                <Icon className="size-4" aria-hidden="true" />
                {t(id)}
              </Link>
            ))}
          </nav>
        )}
        <main className="flex min-w-0 flex-1 flex-col gap-6 px-4 py-6 sm:px-6 sm:py-8">
          {children}
        </main>
      </div>
      <LegalNav
        area={area}
        className="relative z-1 border-t border-border bg-surface px-4 py-4 sm:px-6"
      />
      <nav
        aria-label={t('bottomLabel')}
        className={cn(
          'sticky bottom-0 z-10 grid border-t border-border bg-surface sm:hidden',
          meetings ? 'grid-cols-4' : 'grid-cols-3',
        )}
      >
        {sections
          .filter(({ id }) => id !== 'account')
          .map(({ id, href, Icon }) => (
            <Link
              key={id}
              href={href}
              aria-current={section === id ? 'page' : undefined}
              className={cn(
                'flex h-14 items-center justify-center text-sm font-semibold',
                // Four of them fit only with the icon above the word.
                meetings ? 'flex-col gap-0.5 text-xs' : 'gap-2',
                focusRing,
                (section ?? 'courses') === id ? 'text-primary' : 'text-text-secondary',
              )}
            >
              <Icon className="size-5" aria-hidden="true" />
              {t(id)}
            </Link>
          ))}
        <AccountMenu name={user.name} email={user.email} variant="bottom" />
      </nav>
    </div>
  );
}

import { cn, Link } from '@openeduro/ui';
import { BookOpen } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import type { StudentPlatform } from '../../../lib/student-platform';
import { AccountMenu } from './account-menu';
import { BrandMark } from './brand-mark';

const focusRing =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

/**
 * The student area's frame (mockups StudentHome, StudentHomeMobile, LessonMobile): the platform's mark and name, and
 * the account; on narrow screens a menu at the bottom with "Kursy" and "Konto". The search, the notifications and the
 * menu of community, bookings and purchases come with their phases. `current` marks "Kursy" as the page itself (the
 * home) rather than the section the page belongs to; `wide` makes room for the lesson's program beside it.
 */
export async function StudentShell({
  area,
  user,
  current = false,
  wide = false,
  children,
}: {
  area: StudentPlatform;
  user: { name: string; email: string };
  current?: boolean;
  wide?: boolean;
  children: ReactNode;
}) {
  const t = await getTranslations('web.learn.nav');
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
      <main
        className={cn(
          'mx-auto flex w-full flex-1 flex-col gap-6 px-4 py-6 sm:px-6 sm:py-8',
          wide ? 'max-w-6xl' : 'max-w-5xl',
        )}
      >
        {children}
      </main>
      <nav
        aria-label={t('label')}
        className="sticky bottom-0 z-10 grid grid-cols-2 border-t border-border bg-surface sm:hidden"
      >
        <Link
          href="/learn"
          aria-current={current ? 'page' : undefined}
          className={`flex h-14 items-center justify-center gap-2 text-sm font-semibold text-primary ${focusRing}`}
        >
          <BookOpen className="size-5" aria-hidden="true" />
          {t('courses')}
        </Link>
        <AccountMenu name={user.name} email={user.email} variant="bottom" />
      </nav>
    </div>
  );
}

import { Link } from '@openeduro/ui';
import type { ReactNode } from 'react';
import type { StudentPlatform } from '../../../lib/student-platform';
import { AccountMenu } from './account-menu';
import { BrandMark } from './brand-mark';

const focusRing =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

/**
 * The student area's frame (mockup StudentHome): the platform's mark and name, and the account. The search, the
 * notifications and the menu of courses, community, bookings and purchases come with their phases.
 */
export function StudentShell({
  area,
  user,
  children,
}: {
  area: StudentPlatform;
  user: { name: string; email: string };
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-screen flex-col bg-surface">
      <header className="flex h-16 shrink-0 items-center gap-4 border-b border-border px-4 sm:px-6">
        <Link
          href="/learn"
          className={`flex min-w-0 items-center gap-2.5 rounded-md text-text-secondary ${focusRing}`}
        >
          <BrandMark name={area.platform.name} logoUrl={area.logoUrl} className="size-8" />
          <span className="truncate text-lg font-medium">{area.platform.name}</span>
        </Link>
        <div className="ml-auto">
          <AccountMenu name={user.name} email={user.email} />
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-4 py-8 sm:px-6">
        {children}
      </main>
    </div>
  );
}

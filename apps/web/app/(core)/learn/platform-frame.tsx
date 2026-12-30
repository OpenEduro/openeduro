import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import type { StudentPlatform } from '../../../lib/student-platform';
import { SignOutButton } from './account-menu';
import { BrandMark } from './brand-mark';
import { LegalNav } from './legal-nav';

/** The frame of the student sign-in screens (mockup StudentLogin): the platform's mark above a centred column. */
export function PlatformFrame({ area, children }: { area: StudentPlatform; children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-surface-muted px-4 py-10">
      <div className="flex items-center gap-2.5">
        <BrandMark name={area.platform.name} logoUrl={area.logoUrl} />
        <span className="text-xl font-medium text-text-secondary">{area.platform.name}</span>
      </div>
      <main className="flex w-full max-w-110 flex-col items-center gap-4">{children}</main>
      <LegalNav area={area} />
    </div>
  );
}

/**
 * A platform waiting for its deletion is closed to its students until the creator cancels it (ADR 0015); new copy,
 * no mockup. The sign-in screens show it inside their frame.
 */
export async function ClosedNotice() {
  const t = await getTranslations('web.learn.closed');
  return (
    <div className="flex w-full flex-col gap-2 rounded-2xl border border-border bg-surface p-6 sm:p-8">
      <h1 className="text-2xl font-semibold">{t('title')}</h1>
      <p className="text-text-secondary">{t('description')}</p>
    </div>
  );
}

/** The closed platform on a page of its own. */
export function PlatformClosed({ area }: { area: StudentPlatform }) {
  return (
    <PlatformFrame area={area}>
      <ClosedNotice />
    </PlatformFrame>
  );
}

/** Signed in with an account that has no place on this platform (e.g. another platform's student). */
export async function PlatformNoAccess({ area, email }: { area: StudentPlatform; email: string }) {
  const t = await getTranslations('web.learn.noAccess');
  return (
    <PlatformFrame area={area}>
      <div className="flex w-full flex-col gap-4 rounded-2xl border border-border bg-surface p-6 sm:p-8">
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        <p className="text-text-secondary">
          {t('description', { email, platform: area.platform.name })}
        </p>
        <SignOutButton className="self-start" />
      </div>
    </PlatformFrame>
  );
}

'use client';

import { cn, Link } from '@openeduro/ui';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';

/**
 * Only sections that exist are listed, in the mockups' order; brand, payments, team and the rest join with their
 * modules (PLAN 1.7).
 */
const SECTIONS = [
  { id: 'payments', href: '/admin/settings/payments' },
  { id: 'video', href: '/admin/settings/video' },
  { id: 'data', href: '/admin/settings/data' },
] as const;

export function SettingsNav() {
  const t = useTranslations('web.settings');
  const pathname = usePathname();
  return (
    <nav aria-label={t('nav')}>
      <ul className="flex flex-col gap-1">
        {SECTIONS.map((section) => {
          const current = pathname === section.href;
          return (
            <li key={section.id}>
              <Link
                href={section.href}
                aria-current={current ? 'page' : undefined}
                className={cn(
                  'block rounded-lg px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
                  current
                    ? 'bg-accent font-semibold text-accent-foreground'
                    : 'text-text-secondary hover:bg-surface-muted',
                )}
              >
                {t(`sections.${section.id}`)}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

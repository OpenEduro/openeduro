'use client';

import { cn, Link } from '@openeduro/ui';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import {
  BRAND_SETTINGS_PATH,
  INTEGRATIONS_SETTINGS_PATH,
  LEGAL_SETTINGS_PATH,
} from '../../../../../lib/settings-paths';

/**
 * Only sections that exist are listed, in the mockups' order; team and the rest join with their modules
 * (PLAN 1.7). `MANAGERS_ONLY` are for owners and admins.
 */
const SECTIONS = [
  { id: 'brand', href: BRAND_SETTINGS_PATH },
  { id: 'payments', href: '/admin/settings/payments' },
  { id: 'legal', href: LEGAL_SETTINGS_PATH },
  { id: 'integrations', href: INTEGRATIONS_SETTINGS_PATH },
  { id: 'video', href: '/admin/settings/video' },
  { id: 'data', href: '/admin/settings/data' },
] as const;
const MANAGERS_ONLY: readonly string[] = ['brand', 'legal', 'integrations'];

export function SettingsNav({ canManage }: { canManage: boolean }) {
  const t = useTranslations('web.settings');
  const pathname = usePathname();
  return (
    <nav aria-label={t('nav')}>
      <ul className="flex flex-col gap-1">
        {SECTIONS.filter(({ id }) => canManage || !MANAGERS_ONLY.includes(id)).map((section) => {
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

'use client';

import { cn, Link } from '@openeduro/ui';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';

/** The list of settings sections; the layout decides which ones and in what language (`settings-sections.ts`). */
export function SettingsNav({
  sections,
}: {
  sections: readonly { href: string; label: string }[];
}) {
  const t = useTranslations('web.settings');
  const pathname = usePathname();
  return (
    <nav aria-label={t('nav')}>
      <ul className="flex flex-col gap-1">
        {sections.map((section) => {
          const current = pathname === section.href;
          return (
            // Two entries may share an address, so the text is the key.
            <li key={section.label}>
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
                {section.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

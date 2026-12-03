'use client';

import { AppShell, Button, Link, SidebarNav, TopbarSearch } from '@openeduro/ui';
import { CircleHelp } from 'lucide-react';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';

const PRODUCT_NAME = 'OpenEduro';
const focusRing =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => (Array.from(part)[0] ?? '').toUpperCase())
    .join('');
}

/** The creator panel's shell (mockup `Main`): topbar and grouped menu around every `/admin` page. */
export function CreatorShell({
  userName,
  helpUrl,
  children,
}: {
  userName: string;
  helpUrl: string;
  children: ReactNode;
}) {
  const t = useTranslations('web.shell');
  const pathname = usePathname();
  return (
    <AppShell
      labels={{ skipToContent: t('skipToContent'), openMenu: t('menu'), closeMenu: t('closeMenu') }}
      brand={
        <Link
          href="/admin"
          className={`flex items-center gap-2.5 rounded-md text-text-secondary ${focusRing}`}
        >
          <span
            aria-hidden="true"
            className="flex size-8 items-center justify-center rounded-lg bg-primary font-bold text-primary-foreground"
          >
            {PRODUCT_NAME.charAt(0)}
          </span>
          <span className="sr-only text-lg font-medium sm:not-sr-only">{PRODUCT_NAME}</span>
        </Link>
      }
      search={
        <TopbarSearch
          action="/admin/search"
          label={t('search')}
          placeholder={t('searchPlaceholder')}
        />
      }
      actions={
        <>
          <Button asChild variant="ghost" size="icon" className="rounded-full text-text-secondary">
            <a href={helpUrl} aria-label={t('help')}>
              <CircleHelp aria-hidden="true" />
            </a>
          </Button>
          <Link
            href="/admin/account"
            aria-label={t('account', { name: userName })}
            className={`flex size-8 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground ${focusRing}`}
          >
            <span aria-hidden="true">{initials(userName)}</span>
          </Link>
        </>
      }
      sidebar={
        <SidebarNav
          label={t('navigation')}
          currentPath={pathname}
          create={{ label: t('create'), href: '/admin/courses/new' }}
          top={[{ label: t('nav.dashboard'), href: '/admin' }]}
          groups={[
            {
              label: t('groups.content'),
              items: [
                { label: t('nav.courses'), href: '/admin/courses' },
                { label: t('nav.products'), href: '/admin/products' },
                { label: t('nav.communities'), href: '/admin/communities' },
              ],
            },
            {
              label: t('groups.sales'),
              items: [
                { label: t('nav.orders'), href: '/admin/orders' },
                { label: t('nav.subscriptions'), href: '/admin/subscriptions' },
                { label: t('nav.coupons'), href: '/admin/coupons' },
              ],
            },
            {
              label: t('groups.people'),
              items: [
                { label: t('nav.students'), href: '/admin/students' },
                { label: t('nav.bookings'), href: '/admin/bookings' },
              ],
            },
            {
              label: t('groups.marketing'),
              items: [
                { label: t('nav.pages'), href: '/admin/pages' },
                { label: t('nav.funnels'), href: '/admin/funnels' },
              ],
            },
          ]}
          bottom={[{ label: t('nav.settings'), href: '/admin/settings' }]}
        />
      }
    >
      {children}
    </AppShell>
  );
}

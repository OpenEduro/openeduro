'use client';

import { AppShell, Button, Link, SidebarNav, SnackbarProvider, TopbarSearch } from '@openeduro/ui';
import { CircleHelp } from 'lucide-react';
import { usePathname, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, type ReactNode } from 'react';
import { isTypingTarget } from '../../../../lib/shortcuts';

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

const SEARCH_PATH = '/admin/search';

/** "/" moves the focus to the topbar search, unless the user is typing or turned the shortcut off (WCAG 2.1.4). */
function useSearchShortcut(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const focusSearch = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (event.defaultPrevented || isTypingTarget(target)) return;
      const input = document.querySelector<HTMLInputElement>('form[role="search"] input[name="q"]');
      // A hidden field (e.g. a collapsed topbar on a phone) cannot take the focus: keep the "/" then.
      if (!input || input.getClientRects().length === 0) return;
      event.preventDefault();
      input.focus();
    };
    document.addEventListener('keydown', focusSearch);
    return () => document.removeEventListener('keydown', focusSearch);
  }, [enabled]);
}

/**
 * The creator panel's shell (mockup `Main`): topbar and grouped menu around every `/admin` page, and the snackbar
 * that confirms what a dialog or a screen did (it stays across navigations).
 */
export function CreatorShell({
  userName,
  helpUrl,
  searchShortcut,
  usage,
  children,
}: {
  userName: string;
  helpUrl: string;
  searchShortcut: boolean;
  /** The block under the menu (`panel-extensions.tsx`). */
  usage?: ReactNode;
  children: ReactNode;
}) {
  const t = useTranslations('web.shell');
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const query = pathname === SEARCH_PATH ? (searchParams.get('q') ?? '') : '';
  useSearchShortcut(searchShortcut);
  return (
    <SnackbarProvider closeLabel={t('closeMessage')}>
      <AppShell
        labels={{
          skipToContent: t('skipToContent'),
          openMenu: t('menu'),
          closeMenu: t('closeMenu'),
        }}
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
            key={query}
            action={SEARCH_PATH}
            label={t('search')}
            placeholder={t('searchPlaceholder')}
            defaultValue={query}
          />
        }
        actions={
          <>
            <Button
              asChild
              variant="ghost"
              size="icon"
              className="rounded-full text-text-secondary"
            >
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
                  // One panel for courses and products (D4): the course screens belong to it.
                  { label: t('nav.products'), href: '/admin/products', also: ['/admin/courses'] },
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
            usage={usage}
          />
        }
      >
        {children}
      </AppShell>
    </SnackbarProvider>
  );
}

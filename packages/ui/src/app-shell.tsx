'use client';

import { Menu, X } from 'lucide-react';
import { Dialog as DialogPrimitive } from 'radix-ui';
import { useEffect, useId, useState, type ReactNode } from 'react';
import { Button } from './button';

/** Tailwind's `lg` breakpoint, where the sidebar replaces the drawer. */
const WIDE_SCREEN = '(min-width: 64rem)';

export interface AppShellLabels {
  skipToContent: string;
  /** Names the menu button and the drawer on narrow screens. */
  openMenu: string;
  closeMenu: string;
}

/**
 * The creator panel's frame (mockup `Main`): a skip link, the topbar, the sidebar and the main content. Below the
 * `lg` breakpoint the sidebar moves into a drawer opened from the topbar (WCAG 1.4.10 reflow); following a link in
 * the drawer closes it. Below `sm` the topbar has no room for the search, so it moves into the drawer too.
 */
export function AppShell({
  labels,
  brand,
  search,
  actions,
  sidebar,
  children,
}: {
  labels: AppShellLabels;
  brand: ReactNode;
  search?: ReactNode;
  actions?: ReactNode;
  sidebar: ReactNode;
  children: ReactNode;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const mainId = useId();
  // The drawer is a modal dialog: left open past `lg` it would stay hidden by CSS while still blocking the page.
  useEffect(() => {
    if (!menuOpen || typeof window.matchMedia !== 'function') return;
    const wide = window.matchMedia(WIDE_SCREEN);
    const closeWhenWide = () => {
      if (wide.matches) setMenuOpen(false);
    };
    closeWhenWide();
    wide.addEventListener('change', closeWhenWide);
    return () => wide.removeEventListener('change', closeWhenWide);
  }, [menuOpen]);
  return (
    <div className="flex min-h-screen flex-col bg-surface text-text-primary">
      <a
        href={`#${mainId}`}
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-surface focus:px-4 focus:py-2 focus:shadow-lg focus:outline-2 focus:outline-ring"
      >
        {labels.skipToContent}
      </a>
      <header className="flex h-16 shrink-0 items-center gap-4 border-b border-border px-4">
        <DialogPrimitive.Root open={menuOpen} onOpenChange={setMenuOpen}>
          <DialogPrimitive.Trigger asChild>
            <Button
              variant="ghost"
              size="icon"
              aria-label={labels.openMenu}
              className="shrink-0 rounded-full lg:hidden"
            >
              <Menu aria-hidden="true" />
            </Button>
          </DialogPrimitive.Trigger>
          <DialogPrimitive.Portal>
            <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-overlay lg:hidden" />
            <DialogPrimitive.Content
              aria-describedby={undefined}
              className="fixed inset-y-0 left-0 z-50 w-72 max-w-[85vw] overflow-y-auto bg-surface shadow-lg lg:hidden"
              onClick={(event) => {
                if (event.target instanceof Element && event.target.closest('a'))
                  setMenuOpen(false);
              }}
            >
              <div className="flex items-center justify-between py-2 pr-2 pl-6">
                <DialogPrimitive.Title className="text-sm font-semibold">
                  {labels.openMenu}
                </DialogPrimitive.Title>
                <DialogPrimitive.Close asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={labels.closeMenu}
                    className="rounded-full"
                  >
                    <X aria-hidden="true" />
                  </Button>
                </DialogPrimitive.Close>
              </div>
              {search ? <div className="px-4 pb-2 sm:hidden">{search}</div> : null}
              {sidebar}
            </DialogPrimitive.Content>
          </DialogPrimitive.Portal>
        </DialogPrimitive.Root>
        <div className="flex shrink-0 items-center lg:w-56">{brand}</div>
        {search ? <div className="hidden min-w-0 flex-[0_1_40rem] sm:block">{search}</div> : null}
        <div className="ml-auto flex shrink-0 items-center gap-2">{actions}</div>
      </header>
      <div className="flex flex-1">
        <div className="hidden w-60 shrink-0 lg:block">{sidebar}</div>
        <main id={mainId} tabIndex={-1} className="min-w-0 flex-1 px-4 py-6 outline-none sm:px-8">
          {children}
        </main>
      </div>
    </div>
  );
}

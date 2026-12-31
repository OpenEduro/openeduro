import { cookies } from 'next/headers';
import { Suspense, type ReactNode } from 'react';
import { helpUrl } from '../../../../lib/help-url';
import { SidebarUsage } from '../../../../lib/panel-extensions';
import { requirePlatform } from '../../../../lib/platform';
import { SHORTCUTS_COOKIE, shortcutsEnabled } from '../../../../lib/shortcuts';
import { CreatorShell } from './creator-shell';

/** The creator panel, for signed-in users with a set-up platform (ADR 0012, 0014). Every page checks again itself. */
export default async function AdminLayout({ children }: { children: ReactNode }) {
  // Each page decides itself whether it stays open while the platform waits for deletion.
  const { session, tenantId } = await requirePlatform({ whileDeleting: true });
  const shortcuts = shortcutsEnabled((await cookies()).get(SHORTCUTS_COOKIE)?.value);
  return (
    <CreatorShell
      userName={session.user.name}
      helpUrl={helpUrl()}
      searchShortcut={shortcuts}
      usage={
        // Nothing at all without a block: the menu draws a line above whatever it gets.
        SidebarUsage ? (
          <Suspense>
            <SidebarUsage tenantId={tenantId} />
          </Suspense>
        ) : undefined
      }
    >
      {children}
    </CreatorShell>
  );
}

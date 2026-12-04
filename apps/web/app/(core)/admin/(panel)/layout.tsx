import { cookies } from 'next/headers';
import type { ReactNode } from 'react';
import { helpUrl } from '../../../../lib/help-url';
import { requirePlatform } from '../../../../lib/platform';
import { SHORTCUTS_COOKIE, shortcutsEnabled } from '../../../../lib/shortcuts';
import { CreatorShell } from './creator-shell';

/** The creator panel, for signed-in users with a set-up platform (ADR 0012, 0014). Every page checks again itself. */
export default async function AdminLayout({ children }: { children: ReactNode }) {
  // Each page decides itself whether it stays open while the platform waits for deletion.
  const { session } = await requirePlatform({ whileDeleting: true });
  const shortcuts = shortcutsEnabled((await cookies()).get(SHORTCUTS_COOKIE)?.value);
  return (
    <CreatorShell userName={session.user.name} helpUrl={helpUrl()} searchShortcut={shortcuts}>
      {children}
    </CreatorShell>
  );
}

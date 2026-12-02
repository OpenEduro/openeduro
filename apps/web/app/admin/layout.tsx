import type { ReactNode } from 'react';
import { helpUrl } from '../../lib/help-url';
import { requireSession } from '../../lib/session';
import { CreatorShell } from './creator-shell';

/** The creator panel, for signed-in users only (ADR 0012). Every page checks the session again itself. */
export default async function AdminLayout({ children }: { children: ReactNode }) {
  const session = await requireSession();
  return (
    <CreatorShell userName={session.user.name} helpUrl={helpUrl()}>
      {children}
    </CreatorShell>
  );
}

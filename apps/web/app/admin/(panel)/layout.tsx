import type { ReactNode } from 'react';
import { helpUrl } from '../../../lib/help-url';
import { requirePlatform } from '../../../lib/platform';
import { CreatorShell } from './creator-shell';

/** The creator panel, for signed-in users with a set-up platform (ADR 0012, 0014). Every page checks again itself. */
export default async function AdminLayout({ children }: { children: ReactNode }) {
  const { session } = await requirePlatform();
  return (
    <CreatorShell userName={session.user.name} helpUrl={helpUrl()}>
      {children}
    </CreatorShell>
  );
}

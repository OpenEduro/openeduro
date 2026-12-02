import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { helpUrl } from '../../lib/help-url';
import { loginUrl, REQUEST_PATH_HEADER } from '../../lib/request-path';
import { currentSession } from '../../lib/session';
import { CreatorShell } from './creator-shell';

/**
 * The creator panel, for signed-in users only (ADR 0012). Layouts do not run again on client navigation and render
 * in parallel with pages, so every page also checks the session itself before it reads data.
 */
export default async function AdminLayout({ children }: { children: ReactNode }) {
  const session = await currentSession();
  if (!session) redirect(loginUrl((await headers()).get(REQUEST_PATH_HEADER)));
  return (
    <CreatorShell userName={session.user.name} helpUrl={helpUrl()}>
      {children}
    </CreatorShell>
  );
}

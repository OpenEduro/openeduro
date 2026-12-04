'use client';

import { LinkProvider } from '@openeduro/ui';
import NextLink from 'next/link';
import type { ReactNode } from 'react';

/** `@openeduro/ui` links navigate with the Next.js router (no full page reloads). */
export function NextLinkProvider({ children }: { children: ReactNode }) {
  return <LinkProvider component={NextLink}>{children}</LinkProvider>;
}

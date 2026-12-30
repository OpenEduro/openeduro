import '@openeduro/design-tokens/tokens.css';
import type { ReactNode } from 'react';
import { requirePlatform } from '../../../../../../lib/platform';
import '@openeduro/theme-sdk/builder/builder.css';
import '../../../../site.css';

/**
 * The preview's own document (PLAN 4, ADR 0019): the page as visitors get it, in the platform's language, without the
 * panel's layout, styles or messages. Only the platform's creators see it.
 * Light only: a public theme has one look (ADR 0040).
 */
export default async function PreviewLayout({ children }: { children: ReactNode }) {
  const { profile } = await requirePlatform();
  return (
    <html lang={profile.locale ?? 'pl'} className="light">
      <body>{children}</body>
    </html>
  );
}

import '@openeduro/design-tokens/tokens.css';
import type { ReactNode } from 'react';
import { currentSite } from '../../../lib/site';
import '@openeduro/theme-sdk/builder/builder.css';
import '../site.css';

/**
 * The document of a platform's public pages (PLAN 4, ADR 0019 and 0027): in the platform's language, without the
 * panel's layout, styles or messages. Nothing of the platform's own interface sits outside the page (ADR 0026).
 * Light only: a public theme has one look (ADR 0040).
 */
export default async function SiteLayout({ children }: { children: ReactNode }) {
  const site = await currentSite();
  return (
    <html lang={site?.language ?? 'pl'} className="light">
      <body>{children}</body>
    </html>
  );
}

import { cn } from '@openeduro/ui';
import { Lock } from 'lucide-react';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import type { CSSProperties, ReactNode } from 'react';
import { brandVariables } from '../../../lib/brand';
import { studentPlatform } from '../../../lib/student-platform';
import { BrandMark } from '../learn/brand-mark';
import { PlatformClosed } from '../learn/platform-frame';
import '../learn/student-area.css';
import { ShopFooter } from './shop-footer';

/** Titles carry the platform's name; the checkout is no page for search engines. */
export async function generateMetadata(): Promise<Metadata> {
  const { platform } = await studentPlatform();
  return {
    title: { template: `%s · ${platform.name}`, default: platform.name },
    robots: { index: false, follow: false },
  };
}

/**
 * The frame of mockups Checkout and ThankYou (PLAN 3) on the platform's address: its mark and name, "Bezpieczna
 * płatność", in the creator's brand colour like the student area (ADR 0028); closed while the platform waits for its
 * deletion (ADR 0015).
 */
export default async function ShopLayout({ children }: { children: ReactNode }) {
  const area = await studentPlatform();
  const brand = brandVariables(area.brandColor);
  const t = await getTranslations('web.checkout');
  return (
    <div
      className={cn(
        'flex min-h-screen flex-col bg-surface-muted text-text-primary',
        brand && 'student-brand',
      )}
      style={brand ? (brand as CSSProperties) : undefined}
    >
      {area.closed ? (
        <PlatformClosed area={area} />
      ) : (
        <>
          <header className="flex h-16 items-center gap-3 border-b border-border bg-surface px-4 sm:px-8">
            <BrandMark name={area.platform.name} logoUrl={area.logoUrl} />
            <span className="font-medium">{area.platform.name}</span>
            <span className="ml-auto flex items-center gap-1.5 text-sm text-text-secondary">
              <Lock aria-hidden="true" className="size-4" />
              {t('secure')}
            </span>
          </header>
          <main className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-8 sm:px-8">
            {children}
          </main>
          <ShopFooter area={area} />
        </>
      )}
    </div>
  );
}

import { cn, Link } from '@openeduro/ui';
import { ShoppingCart } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import type { CSSProperties, ReactNode } from 'react';
import { brandVariables } from '../../../lib/brand';
import { PUBLIC_BOOKING_PATH } from '../../../lib/booking-forms';
import { platformTakesBookings } from '../../../lib/meetings';
import { currentSession } from '../../../lib/session';
import { STORE_PATH } from '../../../lib/store-seo';
import type { StudentPlatform } from '../../../lib/student-platform';
import { ShopFooter } from '../(shop)/shop-footer';
import { BrandMark } from '../learn/brand-mark';
import { PlatformClosed } from '../learn/platform-frame';
import '../learn/student-area.css';

const link =
  'rounded-md px-2 py-1 text-sm font-medium text-text-secondary hover:text-text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

/**
 * The frame of the platform's public screens (mockups Storefront, NotFound; ADR 0041) in the creator's brand colour:
 * its mark and name, the catalogue, the cart and the way in; closed while the platform waits for its deletion.
 */
export async function StoreFrame({
  area,
  children,
}: {
  area: StudentPlatform;
  children: ReactNode;
}) {
  const brand = brandVariables(area.brandColor);
  const t = await getTranslations('web.store.nav');
  const signedIn = !area.closed && (await currentSession()) !== null;
  return (
    <div
      className={cn(
        'flex min-h-screen flex-col bg-background text-text-primary',
        brand && 'student-brand',
      )}
      style={brand ? (brand as CSSProperties) : undefined}
    >
      {area.closed ? (
        <PlatformClosed area={area} />
      ) : (
        <>
          <header className="flex min-h-16 flex-wrap items-center gap-x-4 gap-y-1 border-b border-border bg-surface px-4 py-2 sm:px-8">
            <Link
              href={STORE_PATH}
              className="flex min-w-0 items-center gap-2.5 rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <BrandMark name={area.platform.name} logoUrl={area.logoUrl} />
              <span className="truncate font-medium">{area.platform.name}</span>
            </Link>
            <nav
              aria-label={t('label')}
              className="-ml-2 flex flex-wrap items-center gap-1 sm:ml-auto"
            >
              <Link href={STORE_PATH} className={link}>
                {t('store')}
              </Link>
              {!area.closed && (await platformTakesBookings(area.platform.id)) ? (
                <Link href={PUBLIC_BOOKING_PATH} className={link}>
                  {t('meetings')}
                </Link>
              ) : null}
              <Link href="/checkout" className={cn(link, 'flex items-center gap-1.5')}>
                <ShoppingCart aria-hidden="true" className="size-4" />
                {t('cart')}
              </Link>
              <Link href="/learn" className={link}>
                {t(signedIn ? 'myCourses' : 'signIn')}
              </Link>
            </nav>
          </header>
          <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 px-4 py-8 sm:px-8">
            {children}
          </main>
          <ShopFooter area={area} />
        </>
      )}
    </div>
  );
}

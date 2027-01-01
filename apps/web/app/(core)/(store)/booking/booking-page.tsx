import { Breadcrumbs } from '@openeduro/ui';
import type { Metadata } from 'next';
import { getLocale, getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { withTenant } from '@openeduro/db';
import { PUBLIC_BOOKING_PATH } from '../../../../lib/booking-forms';
import { readCalendar } from '../../../../lib/calendars';
import { getOrm } from '../../../../lib/db';
import { legalLinks } from '../../../../lib/legal';
import { jsonLd } from '../../../../lib/page-seo';
import { formatMoney } from '../../../../lib/price-forms';
import { currentSite } from '../../../../lib/site';
import { STORE_PATH, bookingStructuredData } from '../../../../lib/store-seo';
import { CheckoutLegal } from '../../(shop)/checkout/consents';
import { BookingForm } from './booking-form';
import { bookingVisit, startsOf } from './load';

/** The head of `/booking`, or of one type's own address. */
export async function bookingMetadata(slug?: string): Promise<Metadata> {
  const t = await getTranslations('web.booking');
  const site = await currentSite();
  const { types } = await bookingVisit();
  const type = types.find((each) => each.slug === slug);
  const platform = site?.name ?? '';
  const url = `${site?.origin ?? ''}${PUBLIC_BOOKING_PATH}${type ? `/${type.slug}` : ''}`;
  const title = type?.name ?? t('title');
  const description = type
    ? t('typeDescription', { name: type.name, minutes: type.minutes, platform })
    : t('description', { platform });
  return {
    title,
    description,
    ...(site ? { alternates: { canonical: url } } : {}),
    // A closed type's address still works for those who hold a package, but is nothing to find.
    ...(type && !type.active ? { robots: { index: false, follow: false } } : {}),
    openGraph: { type: 'website', url, title, description, siteName: platform },
  };
}

/**
 * Mockup BookingPage (PLAN Phase 5, ADR 0058) on the platform's address: the meeting type, a free time in the visitor's
 * time zone and their details. `slug` chooses a type; without one the first is chosen.
 */
export async function BookingPage({ slug }: { slug?: string }) {
  const { area, user, types } = await bookingVisit();
  if (area.closed) return null;
  const chosen = slug === undefined ? types[0] : types.find((type) => type.slug === slug);
  if (!chosen) notFound();
  const site = await currentSite();
  const tenantId = area.platform.id;
  await readCalendar(tenantId);
  const starts = await withTenant(await getOrm(), tenantId, (em) =>
    startsOf({ em, tenantId }, chosen, area.timeZone),
  );
  const t = await getTranslations('web.booking');
  const tStore = await getTranslations('web.store');
  const locale = await getLocale();
  return (
    <>
      <Breadcrumbs
        label={tStore('breadcrumbs')}
        backLabel={tStore('back')}
        items={[{ label: tStore('title'), href: STORE_PATH }, { label: t('title') }]}
      />
      <h1 className="text-3xl font-semibold text-balance">{t('title')}</h1>
      <CheckoutLegal links={await legalLinks(area)} platformName={area.platform.name}>
        <BookingForm
          types={types.map((type) => ({
            id: type.id,
            name: type.name,
            slug: type.slug,
            minutes: type.minutes,
            price:
              type.price.amount > 0
                ? formatMoney(type.price.amount, type.price.currency, locale)
                : null,
            priceKey: `${type.price.amount}:${type.price.currency}`,
            place: type.place,
            cancelHours: type.cancelHours,
            question: type.question,
            left: type.left,
          }))}
          initial={{ typeId: chosen.id, starts }}
          platformTimeZone={area.timeZone}
          user={user ? { name: user.name, email: user.email } : null}
        />
      </CheckoutLegal>
      {site ? (
        <script
          type="application/ld+json"
          // Escaped so creator text cannot end the script (lib/page-seo.ts).
          dangerouslySetInnerHTML={{
            __html: jsonLd(
              bookingStructuredData(
                site,
                types.filter(({ active, slug: each }) => active && (!slug || each === slug)),
              ),
            ),
          }}
        />
      ) : null}
    </>
  );
}

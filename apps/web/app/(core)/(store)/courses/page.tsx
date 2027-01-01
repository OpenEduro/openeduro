import {
  CATALOG_LIST_TYPES,
  STOREFRONT_PAGE_SIZE,
  storefront,
  type CatalogListType,
  type StorefrontCard,
} from '@openeduro/app';
import { meetingTypes, type MeetingType } from '@openeduro/booking';
import { withTenant } from '@openeduro/db';
import { Button, cn, EmptyState, Link } from '@openeduro/ui';
import { ShoppingBag } from 'lucide-react';
import type { Metadata } from 'next';
import { getLocale, getTranslations } from 'next-intl/server';
import { PUBLIC_BOOKING_PATH } from '../../../../lib/booking-forms';
import { getOrm } from '../../../../lib/db';
import { jsonLd } from '../../../../lib/page-seo';
import { platformProfile } from '../../../../lib/platform';
import { formatMoney } from '../../../../lib/price-forms';
import { currentSite } from '../../../../lib/site';
import { STORE_PATH, storeStructuredData } from '../../../../lib/store-seo';
import { studentPlatform } from '../../../../lib/student-platform';
import { firstParam, type SearchParams } from '../../(auth)/auth-page';
import { Cover } from '../cover';
import { Price } from '../price';

interface StoreState {
  type: CatalogListType;
  page: number;
}

const href = ({ type, page }: StoreState) => {
  const params = new URLSearchParams();
  if (type !== 'all') params.set('type', type);
  if (page > 1) params.set('page', String(page));
  const search = params.toString();
  return search ? `${STORE_PATH}?${search}` : STORE_PATH;
};

async function stateOf(searchParams: SearchParams): Promise<StoreState> {
  const query = await searchParams;
  const page = Number(firstParam(query.page));
  return {
    type: CATALOG_LIST_TYPES.find((type) => type === firstParam(query.type)) ?? 'all',
    page: Number.isSafeInteger(page) && page > 1 ? page : 1,
  };
}

/** Filters show the same items again: only the whole catalogue is indexed, each of its pages by itself. */
export async function generateMetadata({
  searchParams,
}: {
  searchParams: SearchParams;
}): Promise<Metadata> {
  const t = await getTranslations('web.store');
  const site = await currentSite();
  const state = await stateOf(searchParams);
  const platform = site?.name ?? '';
  const url = `${site?.origin ?? ''}${href({ ...state, type: 'all' })}`;
  const header = site ? await platformProfile(site.tenantId) : null;
  const description =
    [header?.catalogueHeadline, header?.catalogueTagline].filter(Boolean).join(' — ') ||
    t('description', { platform });
  const photo = header?.cataloguePhotoFileId;
  return {
    title: t('title'),
    description,
    ...(site ? { alternates: { canonical: url } } : {}),
    ...(state.type === 'all' ? {} : { robots: { index: false, follow: true } }),
    openGraph: {
      type: 'website',
      url,
      title: t('title'),
      description,
      siteName: platform,
      ...(site && photo ? { images: [{ url: `${site.origin}${site.mediaBase}/${photo}` }] } : {}),
    },
  };
}

/** Mockup Storefront (PLAN 3, ADR 0041): what the platform sells now, by type, a page at a time. */
export default async function StorePage({ searchParams }: { searchParams: SearchParams }) {
  const area = await studentPlatform();
  const site = await currentSite();
  if (area.closed || !site) return null;
  const tenantId = area.platform.id;
  const { type, page } = await stateOf(searchParams);
  const { found, meetings } = await withTenant(await getOrm(), tenantId, async (em) => {
    const context = { em, tenantId };
    return {
      found: await storefront(context, { type, page }),
      meetings: await meetingTypes(context, { active: true }),
    };
  });
  const header = await platformProfile(tenantId);
  const t = await getTranslations('web.store');
  const pages = Math.max(1, Math.ceil(found.total / STOREFRONT_PAGE_SIZE));
  // Meetings are booked, not put in the cart (ADR 0058): a section of their own, below everything or by themselves.
  const withMeetings = meetings.length > 0 && (type === 'all' || type === 'meetings');
  const countOf = (each: CatalogListType) =>
    found.counts[each] + (each === 'all' || each === 'meetings' ? meetings.length : 0);
  const types = CATALOG_LIST_TYPES.filter((each) => each === 'all' || countOf(each) > 0);
  return (
    <>
      <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center sm:gap-6">
        {header.cataloguePhotoFileId ? (
          // Decorative: the headline and the tagline next to it say who this is.
          <img
            src={`${site.mediaBase}/${header.cataloguePhotoFileId}`}
            alt=""
            className="size-24 shrink-0 rounded-full object-cover sm:size-28"
          />
        ) : null}
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-3xl font-semibold text-balance break-words">
            {header.catalogueHeadline ?? t('title')}
          </h1>
          {header.catalogueTagline ? (
            <p className="break-words text-text-secondary">{header.catalogueTagline}</p>
          ) : null}
        </div>
      </div>
      {countOf('all') === 0 ? (
        <EmptyState
          icon={<ShoppingBag />}
          title={t('empty')}
          description={t('emptyDescription')}
          action={
            <Button asChild variant="outline">
              <Link href="/learn">{t('emptyAction')}</Link>
            </Button>
          }
        />
      ) : (
        <>
          {types.length > 2 || type !== 'all' ? (
            <nav aria-label={t('types.label')} className="flex flex-wrap gap-2">
              {types.map((each) => (
                <Link
                  key={each}
                  href={href({ type: each, page: 1 })}
                  aria-current={each === type ? 'page' : undefined}
                  className={cn(
                    'rounded-full border px-4 py-1.5 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
                    each === type
                      ? 'border-primary bg-accent text-accent-foreground'
                      : 'border-border text-text-secondary hover:bg-surface-muted',
                  )}
                >
                  {t(`types.${each}`, { count: countOf(each) })}
                </Link>
              ))}
            </nav>
          ) : null}
          {found.cards.length === 0 ? (
            withMeetings ? null : (
              <p className="text-text-secondary">{t('noneOfType')}</p>
            )
          ) : (
            <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {found.cards.map((card) => (
                <li key={card.id}>
                  <Card card={card} mediaBase={site.mediaBase} />
                </li>
              ))}
            </ul>
          )}
          {pages > 1 ? (
            <nav aria-label={t('pages.label')} className="flex items-center justify-center gap-4">
              {found.page > 1 ? (
                <Button asChild variant="outline">
                  <Link href={href({ type, page: found.page - 1 })}>{t('pages.previous')}</Link>
                </Button>
              ) : null}
              <span className="text-sm text-text-secondary">
                {t('pages.current', { page: found.page, pages })}
              </span>
              {found.page < pages ? (
                <Button asChild variant="outline">
                  <Link href={href({ type, page: found.page + 1 })}>{t('pages.next')}</Link>
                </Button>
              ) : null}
            </nav>
          ) : null}
          {withMeetings ? <Meetings types={meetings} /> : null}
        </>
      )}
      <script
        type="application/ld+json"
        // Escaped so creator text cannot end the script (lib/page-seo.ts).
        dangerouslySetInnerHTML={{ __html: jsonLd(storeStructuredData(site, found.cards)) }}
      />
    </>
  );
}

/** "Spotkania 1:1": what can be booked now, each leading to its own times. */
async function Meetings({ types }: { types: readonly MeetingType[] }) {
  const t = await getTranslations('web.store');
  const tBooking = await getTranslations('web.booking');
  const locale = await getLocale();
  return (
    <section aria-labelledby="meetings" className="flex flex-col gap-4">
      <h2 id="meetings" className="text-xl font-semibold">
        {t('meetings.title')}
      </h2>
      <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {types.map((type) => (
          <li
            key={type.id}
            className="flex flex-col gap-1.5 rounded-xl border border-border bg-surface p-4"
          >
            <h3 className="text-lg font-medium text-pretty break-words">{type.name}</h3>
            <p className="text-sm text-text-secondary">
              {t('meetings.minutes', {
                minutes: type.minutes,
                place: tBooking(`places.${type.place}`),
              })}
            </p>
            <div className="mt-auto flex flex-wrap items-center justify-between gap-3 pt-2">
              <span className="text-lg font-semibold">
                {type.price.amount > 0
                  ? formatMoney(type.price.amount, type.price.currency, locale)
                  : t('free')}
              </span>
              <Button asChild size="sm">
                <Link
                  href={`${PUBLIC_BOOKING_PATH}/${type.slug}`}
                  aria-label={t('meetings.bookOf', { name: type.name })}
                >
                  {t('meetings.book')}
                </Link>
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The whole card is one link: the title's, stretched over it, so the link's name is the title alone. */
async function Card({ card, mediaBase }: { card: StorefrontCard; mediaBase: string }) {
  const t = await getTranslations('web.store');
  return (
    <article className="relative flex h-full flex-col overflow-hidden rounded-xl border border-border bg-surface hover:border-primary has-[a:focus-visible]:outline-2 has-[a:focus-visible]:outline-offset-2 has-[a:focus-visible]:outline-ring">
      <Cover src={card.coverFileId ? `${mediaBase}/${card.coverFileId}` : null} kind={card.kind} />
      <div className="flex flex-1 flex-col gap-1.5 p-4">
        <span className="text-sm text-text-secondary">
          {t(`kinds.${card.kind}`)}
          {card.lessonCount !== null ? ` · ${t('lessons', { count: card.lessonCount })}` : null}
        </span>
        <h2 className="text-lg font-medium text-pretty">
          <Link
            href={card.path}
            className="after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none"
          >
            {card.title}
          </Link>
        </h2>
        <div className="mt-auto pt-2">
          <Price price={card.price} />
        </div>
      </div>
    </article>
  );
}

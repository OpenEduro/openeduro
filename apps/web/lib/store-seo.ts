import type { Storefront, StorefrontItem } from '@openeduro/app';
import { richTextPlain } from '@openeduro/page-document/rich-text';
import type { Metadata } from 'next';

// What search engines and sharing get from the catalogue and the product pages (ADR 0041). Pure functions of what the
// platform sells; the routes render them. Pages built in the builder have their own (page-seo.ts).

/** Where the pages are, as `currentSite` knows it. */
export interface StoreSite {
  origin: string;
  name: string;
  mediaBase: string;
}

export const STORE_PATH = '/courses';
const DESCRIPTION_MAX = 160;
const MINOR_PER_MAJOR = 100;

/** The short description, else the start of the long one, cut at a word; null without either. */
export function itemDescription(
  item: Pick<StorefrontItem, 'description' | 'longDescription'>,
): string | null {
  const text = (item.description?.trim() || richTextPlain(item.longDescription))
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length <= DESCRIPTION_MAX) return text || null;
  const cut = text.slice(0, DESCRIPTION_MAX);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), DESCRIPTION_MAX / 2)).trimEnd()}…`;
}

const coverUrl = (site: StoreSite, coverFileId: string | null) =>
  coverFileId ? `${site.origin}${site.mediaBase}/${coverFileId}` : null;

/** A product page's `<head>`; a hidden course stays out of search results. */
export function itemMetadata(site: StoreSite, item: StorefrontItem): Metadata {
  const url = `${site.origin}${item.path}`;
  const description = itemDescription(item);
  const cover = coverUrl(site, item.coverFileId);
  return {
    title: item.title,
    ...(description ? { description } : {}),
    alternates: { canonical: url },
    ...(item.hidden ? { robots: { index: false, follow: true } } : {}),
    openGraph: {
      type: 'website',
      url,
      title: item.title,
      siteName: site.name,
      ...(description ? { description } : {}),
      ...(cover ? { images: [{ url: cover }] } : {}),
    },
    twitter: { card: cover ? 'summary_large_image' : 'summary' },
  };
}

/** Structured data of a product page: a `Course` or a `Product`, with its offer at today's price. */
export function itemStructuredData(site: StoreSite, item: StorefrontItem): Record<string, unknown> {
  const url = `${site.origin}${item.path}`;
  const description = itemDescription(item);
  const cover = coverUrl(site, item.coverFileId);
  const organization = { '@type': 'Organization', name: site.name, url: `${site.origin}/` };
  const course = item.kind === 'course';
  return {
    '@context': 'https://schema.org',
    '@type': course ? 'Course' : 'Product',
    '@id': url,
    url,
    name: item.title,
    ...(description ? { description } : {}),
    ...(cover ? { image: cover } : {}),
    ...(course
      ? {
          provider: organization,
          inLanguage: item.language,
          hasCourseInstance: { '@type': 'CourseInstance', courseMode: 'Online' },
        }
      : {}),
    offers: {
      '@type': 'Offer',
      url,
      price: (item.price.amount / MINOR_PER_MAJOR).toFixed(2),
      priceCurrency: item.price.currency,
      availability: 'https://schema.org/InStock',
      category: item.price.amount === 0 ? 'Free' : 'Paid',
      seller: organization,
      ...(item.price.until ? { priceValidUntil: item.price.until.toISOString() } : {}),
    },
  };
}

/** Structured data of the booking page (ADR 0058): each meeting as a service with its price. */
export function bookingStructuredData(
  site: StoreSite,
  types: readonly { name: string; slug: string; price: { amount: number; currency: string } }[],
): Record<string, unknown> {
  const provider = { '@type': 'Organization', name: site.name, url: `${site.origin}/` };
  return {
    '@context': 'https://schema.org',
    '@graph': types.map(({ name, slug, price }) => {
      const url = `${site.origin}/booking/${slug}`;
      return {
        '@type': 'Service',
        '@id': url,
        url,
        name,
        provider,
        offers: {
          '@type': 'Offer',
          url,
          price: (price.amount / MINOR_PER_MAJOR).toFixed(2),
          priceCurrency: price.currency,
          availability: 'https://schema.org/InStock',
        },
      };
    }),
  };
}

/** Structured data of the catalogue: the items of the page shown, in order. */
export function storeStructuredData(
  site: StoreSite,
  cards: Storefront['cards'],
): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    itemListElement: cards.map((card, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: card.title,
      url: `${site.origin}${card.path}`,
    })),
  };
}

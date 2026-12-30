import { storefrontPaths, type PageOffer } from '@openeduro/app';
import { withTenant } from '@openeduro/db';
import { getPageTheme, getPublishedPage, type PublishedPage } from '@openeduro/pages';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { cache } from 'react';
import { getOrm } from '../../../../lib/db';
import { notFoundMetadata } from '../../../../lib/not-found-metadata';
import {
  jsonLd,
  pageStructuredData,
  publicPageMetadata,
  type PublicPage,
} from '../../../../lib/page-seo';
import { hasSignUp } from '@openeduro/page-document/document';
import { pageOffers, pageSignUp } from '../../../../lib/page-offers';
import { isFreeProduct } from '../../../../lib/sign-up-view';
import { pageTheme } from '../../../../lib/page-theme';
import { currentSite, type Site } from '../../../../lib/site';
import { STORE_PATH } from '../../../../lib/store-seo';
import type { OfferViews } from '@openeduro/theme-sdk/builder/offer';
import type { SignUpView } from '@openeduro/theme-sdk/builder/sign-up';
import { PageView } from '@openeduro/theme-sdk/builder/page-view';
import { signUpAction } from './actions';

type Params = Promise<{ path?: string[] }>;

interface Found {
  site: Site;
  page: PublishedPage;
  theme: string;
  /** What the page sells, read on every visit (ADR 0043). */
  own: PageOffer | null;
  offers: OfferViews;
  /** The form of its free product (ADR 0044). */
  signUp: SignUpView | null;
}

/** A text, so that `cache` finds the same address again. */
const addressOf = (segments: readonly string[] = []) => `/${segments.join('/')}`;

/** The address's published page with its platform, read once per request; null when there is none. */
const load = cache(async (path: string): Promise<Found | null> => {
  const site = await currentSite();
  if (!site) return null;
  return withTenant(await getOrm(), site.tenantId, async (em) => {
    const context = { em, tenantId: site.tenantId };
    const page = await getPublishedPage(context, path);
    if (!page) return null;
    const sold = await pageOffers(context, page, { language: site.language, preview: false });
    const signUp = hasSignUp(page.document)
      ? await pageSignUp(context, sold.own, {
          language: site.language,
          platform: site.name,
          origin: site.origin,
        })
      : null;
    return { site, page, theme: await getPageTheme(context), ...sold, signUp };
  });
});

const publicPage = ({ site, page, own }: Found): PublicPage => ({
  document: page.document,
  name: page.name,
  path: page.path,
  origin: site.origin,
  siteName: site.name,
  language: site.language,
  mediaBase: site.mediaBase,
  offer: own,
});

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const found = await load(addressOf((await params).path));
  return found ? publicPageMetadata(publicPage(found)) : notFoundMetadata();
}

/**
 * A published page on its platform's address (PLAN 4, ADR 0027): the version visitors see, its stylesheet compiled
 * when it was published, its structured data. Without a page at `/`, the address opens the
 * catalogue when the platform sells anything, else the student area (ADR 0041).
 */
export default async function SitePage({ params }: { params: Params }) {
  const segments = (await params).path ?? [];
  const found = await load(addressOf(segments));
  if (!found) {
    const site = segments.length === 0 ? await currentSite() : null;
    if (site) {
      const selling = await withTenant(await getOrm(), site.tenantId, (em) =>
        storefrontPaths({ em, tenantId: site.tenantId }),
      );
      redirect(selling.length > 0 ? STORE_PATH : '/learn');
    }
    notFound();
  }
  const page = publicPage(found);
  const { own, signUp } = found;
  const form =
    signUp && own && isFreeProduct(own)
      ? { ...signUp, submit: signUpAction.bind(null, own.id) }
      : signUp;
  return (
    <>
      <PageView
        document={page.document}
        css={found.page.css}
        mediaBase={page.mediaBase}
        offers={found.offers}
        signUp={form}
        themeCss={pageTheme(found.theme, found.site.brandColor).css}
      />
      <script
        type="application/ld+json"
        // Escaped so creator text cannot end the script (lib/page-seo.ts).
        dangerouslySetInnerHTML={{ __html: jsonLd(pageStructuredData(page)) }}
      />
    </>
  );
}

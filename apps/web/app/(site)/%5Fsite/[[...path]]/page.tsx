import { storefrontPaths } from '@openeduro/app';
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
import { pageTheme } from '../../../../lib/page-theme';
import { currentSite, type Site } from '../../../../lib/site';
import { STORE_PATH } from '../../../../lib/store-seo';
import { PageView } from '@openeduro/theme-sdk/builder/page-view';

type Params = Promise<{ path?: string[] }>;

/** The address's published page with its platform, read once per request; null when there is none. */
const load = cache(
  async (
    segments: readonly string[],
  ): Promise<{ site: Site; page: PublishedPage; theme: string } | null> => {
    const site = await currentSite();
    if (!site) return null;
    return withTenant(await getOrm(), site.tenantId, async (em) => {
      const context = { em, tenantId: site.tenantId };
      const page = await getPublishedPage(context, `/${segments.join('/')}`);
      return page ? { site, page, theme: await getPageTheme(context) } : null;
    });
  },
);

const publicPage = ({ site, page }: { site: Site; page: PublishedPage }): PublicPage => ({
  document: page.document,
  name: page.name,
  path: page.path,
  origin: site.origin,
  siteName: site.name,
  language: site.language,
  mediaBase: site.mediaBase,
});

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const found = await load((await params).path ?? []);
  return found ? publicPageMetadata(publicPage(found)) : notFoundMetadata();
}

/**
 * A published page on its platform's address (PLAN 4, ADR 0027): the version visitors see, its stylesheet compiled
 * when it was published, its structured data. Without a page at `/`, the address opens the
 * catalogue when the platform sells anything, else the student area (ADR 0041).
 */
export default async function SitePage({ params }: { params: Params }) {
  const segments = (await params).path ?? [];
  const found = await load(segments);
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
  return (
    <>
      <PageView
        document={page.document}
        css={found.page.css}
        mediaBase={page.mediaBase}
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

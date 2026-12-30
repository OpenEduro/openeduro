import type { SignUpView } from '@openeduro/theme-sdk/builder/sign-up';
import { withTenant } from '@openeduro/db';
import { compilePageCss } from '@openeduro/page-document/styles/compile';
import { getPage, getPageTheme, type PageDetail } from '@openeduro/pages';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { getOrm } from '../../../../../../lib/db';
import { pageOffers, pageSignUp } from '../../../../../../lib/page-offers';
import { pageTheme } from '../../../../../../lib/page-theme';
import { platformName, requirePlatform } from '../../../../../../lib/platform';
import type { EditorTheme } from '@openeduro/theme-sdk/builder/theme-context';
import type { OfferViews } from '@openeduro/theme-sdk/builder/offer';
import { PageView, pageTitle } from '@openeduro/theme-sdk/builder/page-view';

type Params = Promise<{ pageId: string }>;

const loadPage = cache(
  async (
    pageId: string,
  ): Promise<{
    page: PageDetail;
    tenantId: string;
    theme: EditorTheme;
    offers: OfferViews;
    signUp: SignUpView | null;
  }> => {
    const { tenantId, profile } = await requirePlatform();
    const name = await platformName(tenantId);
    const language = profile.locale ?? 'pl';
    const found = await withTenant(await getOrm(), tenantId, async (em) => {
      const context = { em, tenantId };
      const page = await getPage(context, pageId);
      if (!page) return null;
      const { own, offers } = await pageOffers(
        context,
        { item: page.item, document: page.draft },
        { language, preview: true },
      );
      const signUp = await pageSignUp(context, own, { language, platform: name, origin: '' });
      return { page, offers, signUp, theme: await getPageTheme(context) };
    });
    if (!found) notFound();
    return { ...found, tenantId, theme: pageTheme(found.theme, profile.brandColor) };
  },
);

/** A draft is never for search engines. */
export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { page } = await loadPage((await params).pageId);
  return { ...pageTitle(page.draft, page.name), robots: { index: false, follow: false } };
}

/** "Podgląd" of the builder: the saved draft rendered as the public page will be. */
export default async function PagePreview({ params }: { params: Params }) {
  const { page, tenantId, theme, offers, signUp } = await loadPage((await params).pageId);
  return (
    <PageView
      document={page.draft}
      css={compilePageCss(page.draft)}
      mediaBase={`/media/${tenantId}`}
      themeCss={theme.css}
      offers={offers}
      signUp={signUp}
    />
  );
}

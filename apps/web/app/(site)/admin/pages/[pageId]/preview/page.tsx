import { withTenant } from '@openeduro/db';
import { compilePageCss } from '@openeduro/page-document/styles/compile';
import { getPage, getPageTheme, type PageDetail } from '@openeduro/pages';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { getOrm } from '../../../../../../lib/db';
import { pageTheme } from '../../../../../../lib/page-theme';
import { requirePlatform } from '../../../../../../lib/platform';
import type { EditorTheme } from '@openeduro/theme-sdk/builder/theme-context';
import { PageView, pageTitle } from '@openeduro/theme-sdk/builder/page-view';

type Params = Promise<{ pageId: string }>;

const loadPage = cache(
  async (pageId: string): Promise<{ page: PageDetail; tenantId: string; theme: EditorTheme }> => {
    const { tenantId, profile } = await requirePlatform();
    const [page, theme] = await withTenant(await getOrm(), tenantId, async (em) => [
      await getPage({ em, tenantId }, pageId),
      await getPageTheme({ em, tenantId }),
    ]);
    if (!page) notFound();
    return { page, tenantId, theme: pageTheme(theme, profile.brandColor) };
  },
);

/** A draft is never for search engines. */
export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { page } = await loadPage((await params).pageId);
  return { ...pageTitle(page.draft, page.name), robots: { index: false, follow: false } };
}

/** "Podgląd" of the builder: the saved draft rendered as the public page will be. */
export default async function PagePreview({ params }: { params: Params }) {
  const { page, tenantId, theme } = await loadPage((await params).pageId);
  return (
    <PageView
      document={page.draft}
      css={compilePageCss(page.draft)}
      mediaBase={`/media/${tenantId}`}
      themeCss={theme.css}
    />
  );
}

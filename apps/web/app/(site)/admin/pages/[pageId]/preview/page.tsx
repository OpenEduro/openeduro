import { withTenant } from '@openeduro/db';
import { compilePageCss } from '@openeduro/page-document/styles/compile';
import { getPage, type PageDetail } from '@openeduro/pages';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { getOrm } from '../../../../../../lib/db';
import { requirePlatform } from '../../../../../../lib/platform';
import { PageView, pageTitle } from '../../../../../../page-builder/page-view';

type Params = Promise<{ pageId: string }>;

const loadPage = cache(async (pageId: string): Promise<{ page: PageDetail; tenantId: string }> => {
  const { tenantId } = await requirePlatform();
  const page = await withTenant(await getOrm(), tenantId, (em) =>
    getPage({ em, tenantId }, pageId),
  );
  if (!page) notFound();
  return { page, tenantId };
});

/** A draft is never for search engines. */
export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { page } = await loadPage((await params).pageId);
  return { ...pageTitle(page.draft, page.name), robots: { index: false, follow: false } };
}

/** "Podgląd" of the builder: the saved draft rendered as the public page will be. */
export default async function PagePreview({ params }: { params: Params }) {
  const { page, tenantId } = await loadPage((await params).pageId);
  return (
    <PageView
      document={page.draft}
      css={compilePageCss(page.draft)}
      mediaBase={`/media/${tenantId}`}
    />
  );
}

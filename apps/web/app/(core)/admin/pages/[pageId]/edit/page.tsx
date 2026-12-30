import { withTenant } from '@openeduro/db';
import { getPage, getPageTheme, type PageDetail } from '@openeduro/pages';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { getOrm } from '../../../../../../lib/db';
import { pageTheme } from '../../../../../../lib/page-theme';
import { requirePlatform } from '../../../../../../lib/platform';
import type { EditorTheme } from '@openeduro/theme-sdk/builder/theme-context';
import { editorSafeData, type BuilderData } from '@openeduro/theme-sdk/builder/blocks';
import '@openeduro/theme-sdk/builder/builder.css';
import { PageBuilder } from './page-builder';

type Params = Promise<{ pageId: string }>;

/** The page of the address, read once per request; another platform's page is not found. */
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

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  return { title: (await loadPage((await params).pageId)).page.name };
}

/**
 * Mockup `Builder` (PLAN 4): the page builder as a full-screen editor, outside the panel's shell. The draft is saved
 * as it changes; publishing makes it what visitors see.
 */
export default async function PageBuilderPage({ params }: { params: Params }) {
  const { page, tenantId, theme } = await loadPage((await params).pageId);
  return (
    <PageBuilder
      page={{
        id: page.id,
        name: page.name,
        path: page.path,
        revision: page.revision,
        status: page.status,
        savedAt: page.draftSavedAt.toISOString(),
      }}
      data={editorSafeData(page.draft as unknown as BuilderData)}
      mediaBase={`/media/${tenantId}`}
      theme={theme}
    />
  );
}

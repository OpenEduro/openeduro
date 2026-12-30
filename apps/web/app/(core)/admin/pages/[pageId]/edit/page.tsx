import type { SignUpView } from '@openeduro/theme-sdk/builder/sign-up';
import { catalogItems } from '@openeduro/app';
import { withTenant } from '@openeduro/db';
import { getPage, getPageTheme, type PageDetail } from '@openeduro/pages';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { getOrm } from '../../../../../../lib/db';
import { itemValue } from '../../../../../../lib/page-forms';
import { pageOffers, pageSignUp } from '../../../../../../lib/page-offers';
import { pageTheme } from '../../../../../../lib/page-theme';
import { isFreeProduct } from '../../../../../../lib/sign-up-view';
import { platformName, requirePlatform } from '../../../../../../lib/platform';
import type { EditorTheme } from '@openeduro/theme-sdk/builder/theme-context';
import { editorSafeData, type BuilderData } from '@openeduro/theme-sdk/builder/blocks';
import type { OfferViews } from '@openeduro/theme-sdk/builder/offer';
import '@openeduro/theme-sdk/builder/builder.css';
import { PageBuilder } from './page-builder';

type Params = Promise<{ pageId: string }>;

interface Loaded {
  page: PageDetail;
  tenantId: string;
  theme: EditorTheme;
  /** What the page's blocks sell now, and what else they may (ADR 0043). */
  offers: OfferViews;
  /** The form of the page's free product (ADR 0044); null while it has none. */
  signUp: SignUpView | null;
  items: { value: string; label: string }[];
}

/** The page of the address, read once per request; another platform's page is not found. */
const loadPage = cache(async (pageId: string): Promise<Loaded> => {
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
    const items = (await catalogItems(context)).map((item) => ({
      value: itemValue(item),
      label: item.title,
    }));
    const signUp =
      own && isFreeProduct(own)
        ? await pageSignUp(context, own, { language, platform: name, origin: '' })
        : null;
    return { page, offers, signUp, items, theme: await getPageTheme(context) };
  });
  if (!found) notFound();
  return { ...found, tenantId, theme: pageTheme(found.theme, profile.brandColor) };
});

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  return { title: (await loadPage((await params).pageId)).page.name };
}

/**
 * Mockup `Builder` (PLAN 4): the page builder as a full-screen editor, outside the panel's shell. The draft is saved
 * as it changes; publishing makes it what visitors see.
 */
export default async function PageBuilderPage({ params }: { params: Params }) {
  const { page, tenantId, theme, offers, signUp, items } = await loadPage((await params).pageId);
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
      offers={offers}
      signUp={signUp}
      items={items}
    />
  );
}

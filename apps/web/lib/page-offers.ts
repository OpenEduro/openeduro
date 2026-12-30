import { getLegalLinks, legalLinksOn } from '@openeduro/consents';
import { pageOffer, platformTimeZone, type PageOffer } from '@openeduro/app';
import { offeredItems, type PageDocument } from '@openeduro/page-document/document';
import type { PageItem } from '@openeduro/pages';
import type { TenantContext } from '@openeduro/platform';
import type { OfferView, OfferViews } from '@openeduro/theme-sdk/builder/offer';
import type { SignUpView } from '@openeduro/theme-sdk/builder/sign-up';
import { offerView } from './offer-view';
import { signUpView } from './sign-up-view';
import { itemValue, pageItemOf } from './page-forms';

interface Options {
  language: 'pl' | 'en';
  /** The creator's own view: the editor and the preview. */
  preview: boolean;
}

/** One course or product as the blocks show it, by its name in a page (`course:<id>`); null when there is none. */
export async function itemView(
  context: TenantContext,
  item: string,
  options: Options,
): Promise<OfferView | null> {
  const ref = pageItemOf(item);
  const offer = ref ? await pageOffer(context, ref) : null;
  return offer ? offerView(offer, { ...options, timeZone: await platformTimeZone(context) }) : null;
}

/**
 * The form of a page's free product (ADR 0044); null for a page without a product. `origin` is the
 * platform's address, for its documents that are pages.
 */
export async function pageSignUp(
  context: TenantContext,
  own: PageOffer | null,
  { language, platform, origin }: { language: 'pl' | 'en'; platform: string; origin: string },
): Promise<SignUpView | null> {
  if (!own) return null;
  const links = legalLinksOn(origin, await getLegalLinks(context));
  return signUpView(own, { language, platform, links });
}

/** What a page sells as it is now (ADR 0043): its own item, and every item its blocks show. */
export async function pageOffers(
  context: TenantContext,
  { item, document }: { item: PageItem | null; document: PageDocument },
  options: Options,
): Promise<{ own: PageOffer | null; offers: OfferViews }> {
  const others = offeredItems(document);
  if (!item && others.length === 0) return { own: null, offers: {} };
  const timeZone = await platformTimeZone(context);
  const own = item ? await pageOffer(context, item) : null;
  const ownName = item ? itemValue(item) : null;
  const offers: Record<string, OfferView> = {};
  if (own) offers[''] = offerView(own, { ...options, timeZone });
  // One read after another: they share the transaction's connection.
  for (const other of others) {
    const ref = pageItemOf(other);
    const offer = other === ownName ? own : ref && (await pageOffer(context, ref));
    if (offer) offers[other] = offerView(offer, { ...options, timeZone });
  }
  return { own, offers };
}

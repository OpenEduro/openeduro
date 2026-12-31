import {
  LEGAL_DOCUMENTS,
  getLegalLinks,
  isPagePath,
  marketingConsents,
  recordConsents,
  saveLegalLinks,
  withdrawMarketing,
  type LegalAddresses,
  type LegalDocument,
  type LegalLink,
} from '@openeduro/consents';
import { getPublishedPage } from '@openeduro/pages';
import { getOrder } from '@openeduro/payments';
import type { EventBus, TenantContext } from '@openeduro/platform';

// The creator's legal links and the buyers' consents (ADR 0042), composed over consents, pages and payments.

/** The documents whose address is a page of the platform that visitors cannot open. */
async function unpublished(
  context: TenantContext,
  addresses: LegalAddresses,
): Promise<LegalDocument[]> {
  const missing: LegalDocument[] = [];
  for (const document of LEGAL_DOCUMENTS) {
    const address = addresses[document]?.trim();
    if (address && isPagePath(address) && !(await getPublishedPage(context, address))) {
      missing.push(document);
    }
  }
  return missing;
}

/** The links for the settings screen, with those that lead to no published page (any more). */
export async function legalSettings(
  context: TenantContext,
): Promise<{ addresses: LegalAddresses; unpublished: LegalDocument[] }> {
  const addresses = await getLegalLinks(context);
  return { addresses, unpublished: await unpublished(context, addresses) };
}

/** Saves the links; the documents whose page is not published are returned and nothing is saved. */
export async function saveLegalSettings(
  context: TenantContext,
  addresses: Record<LegalDocument, string>,
): Promise<LegalDocument[]> {
  const missing = await unpublished(context, addresses);
  if (missing.length === 0) await saveLegalLinks(context, addresses);
  return missing;
}

/** The texts the buyer ticked; null for a box that was not shown or not ticked. */
export interface TickedTexts {
  terms: string | null;
  withdrawal: string | null;
  marketing: string | null;
}

/** The ticked texts as consents; only the terms name documents. */
export const consentsOf = (texts: TickedTexts, links: readonly LegalLink[]) =>
  (['terms', 'withdrawal', 'marketing'] as const).flatMap((kind) => {
    const text = texts[kind];
    return text ? [{ kind, text, links: kind === 'terms' ? [...links] : [] }] : [];
  });

/**
 * What the buyer agreed to at the checkout, in the order's transaction. A marketing consent given with an order that was
 * never paid ends here: a new tick replaces it, and starting again without the tick takes it back. One given any other
 * way is not touched, as anyone may type the email.
 */
export async function recordCheckoutConsents(
  context: TenantContext,
  events: EventBus,
  {
    userId,
    orderId,
    locale,
    texts,
    links,
  }: {
    userId: string;
    orderId: string;
    locale: string;
    texts: TickedTexts;
    links: readonly LegalLink[];
  },
): Promise<void> {
  const lasting = (await marketingConsents(context, [userId])).get(userId);
  if (lasting?.orderId && !(await getOrder(context, lasting.orderId))?.paidAt) {
    await withdrawMarketing(context, events, userId);
  }
  await recordConsents(context, events, {
    userId,
    orderId,
    locale,
    source: 'checkout',
    consents: consentsOf(texts, links),
  });
}

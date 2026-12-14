import {
  CATALOG_LIST_PAGE_SIZE_MAX,
  catalogList,
  offerEditor,
  type CatalogKind,
  type CatalogListRow,
} from '@openeduro/app';
import type { TenantContext } from '@openeduro/platform';
import { withTenant } from '@openeduro/db';
import { getOrm } from '../../../../../lib/db';
import type { OfferCandidate } from '../../../../../lib/offer-forms';
import type { OfferEditorData } from './offers-editor';

/** At most this many pages of the catalog are read: 2 000 courses and products. */
const PAGES_MAX = 20;

/** The platform's courses and products by title, for the pickers of coupons and offers. */
export async function catalogRows(context: TenantContext): Promise<CatalogListRow[]> {
  const rows: CatalogListRow[] = [];
  // One read after another: they share the transaction's connection.
  for (let page = 1; page <= PAGES_MAX; page += 1) {
    const found = await catalogList(context, {
      type: 'all',
      sort: 'name',
      dir: 'asc',
      page,
      pageSize: CATALOG_LIST_PAGE_SIZE_MAX,
    });
    rows.push(...found.rows);
    if (found.page < page || rows.length >= found.total) break;
  }
  return rows;
}

/**
 * What the editor "Oferty w koszyku" of a course or product shows (ADR 0034 D5): its saved offers with their items'
 * titles, and the platform's other items that can be offered now (published or active, with a price above 0, in the
 * item's currency). Read-only; `saveOffers` checks everything again.
 */
export async function loadOffers(
  tenantId: string,
  main: { kind: CatalogKind; id: string },
): Promise<OfferEditorData> {
  return withTenant(await getOrm(), tenantId, async (em) => {
    const context = { em, tenantId };
    const saved = await offerEditor(context, main);
    const rows = await catalogRows(context);
    const own = rows.find((row) => row.kind === main.kind && row.id === main.id);
    const currency = own?.price?.currency ?? null;
    const candidates: OfferCandidate[] = rows.flatMap((row) => {
      const live = row.kind === 'course' ? row.status === 'published' : row.status === 'active';
      if (!live || !row.price || row.price.amount <= 0) return [];
      if (row.kind === main.kind && row.id === main.id) return [];
      if (currency && row.price.currency !== currency) return [];
      return [
        {
          kind: row.kind,
          id: row.id,
          title: row.title,
          price: row.price.amount,
          currency: row.price.currency,
        },
      ];
    });
    return {
      main,
      offers: saved.map((offer) => ({
        kind: offer.kind,
        id: offer.id,
        title: offer.title,
        amount: offer.amount,
        description: offer.description,
        forSale: offer.forSale,
      })),
      candidates,
    };
  });
}

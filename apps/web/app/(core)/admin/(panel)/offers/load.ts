import { offerEditor, type CatalogKind } from '@openeduro/app';
import { listCourses } from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import type { TenantContext } from '@openeduro/platform';
import { listProducts } from '@openeduro/products';
import { getOrm } from '../../../../../lib/db';
import type { OfferCandidate } from '../../../../../lib/offer-forms';
import type { OfferEditorData } from './offers-editor';

/** Rows read from a module at once (its largest page), and the most pages read: 2 000 courses and 2 000 products. */
const READ_PAGE_SIZE = 100;
const READ_PAGES_MAX = 20;

/** A course or product of the platform, for the pickers of coupons and offers. */
export interface CatalogItem {
  kind: CatalogKind;
  id: string;
  title: string;
  /** Published and not private (a course), or active (a product): what may be sold. */
  live: boolean;
  price: { amount: number; currency: string } | null;
}

/** Every page of a module's list, up to the bound. One read after another: they share the transaction's connection. */
async function readAll<T>(
  read: (page: number) => Promise<{ items: T[]; total: number }>,
): Promise<T[]> {
  const items: T[] = [];
  for (let page = 1; page <= READ_PAGES_MAX; page += 1) {
    const found = await read(page);
    items.push(...found.items);
    if (found.items.length < READ_PAGE_SIZE || items.length >= found.total) break;
  }
  return items;
}

/**
 * The platform's courses and products by title, each module's list read once through its public function (the
 * panel's catalog list reads everything for each of its pages, and counts sales, which pickers do not need).
 */
export async function catalogItems(context: TenantContext): Promise<CatalogItem[]> {
  const courses = await readAll(async (page) => {
    const found = await listCourses(context, { page, pageSize: READ_PAGE_SIZE });
    return { items: found.courses, total: found.total };
  });
  const products = await readAll(async (page) => {
    const found = await listProducts(context, { page, pageSize: READ_PAGE_SIZE });
    return { items: found.products, total: found.total };
  });
  const items: CatalogItem[] = [
    ...courses.map((course) => ({
      kind: 'course' as const,
      id: course.id,
      title: course.title,
      live: course.status === 'published' && course.visibility !== 'private',
      price: course.price,
    })),
    ...products.map((product) => ({
      kind: 'product' as const,
      id: product.id,
      title: product.title,
      live: product.status === 'active',
      price: product.price,
    })),
  ];
  return items.sort((a, b) => a.title.localeCompare(b.title, 'pl'));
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
    const items = await catalogItems(context);
    const own = items.find((item) => item.kind === main.kind && item.id === main.id);
    const currency = own?.price?.currency ?? null;
    const candidates: OfferCandidate[] = items.flatMap((item) => {
      if (!item.live || !item.price || item.price.amount <= 0) return [];
      if (item.kind === main.kind && item.id === main.id) return [];
      if (currency && item.price.currency !== currency) return [];
      return [
        {
          kind: item.kind,
          id: item.id,
          title: item.title,
          price: item.price.amount,
          currency: item.price.currency,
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

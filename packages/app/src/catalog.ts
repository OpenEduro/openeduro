import { coursePrice } from '@openeduro/courses';
import type { SaleItem } from '@openeduro/payments';
import type { TenantContext } from '@openeduro/platform';

/** What a cart holds (ADR 0032): courses, and the products module's products. */
export const CATALOG_KINDS = ['course', 'product'] as const;
export type CatalogKind = (typeof CATALOG_KINDS)[number];

/** An item in a cart as the browser keeps it: its kind and id only, never a price. */
export interface CatalogRef {
  kind: CatalogKind;
  id: string;
}

/** A cart as the platform sells it now: its items at today's prices, and those no longer for sale. */
export interface Cart {
  items: SaleItem[];
  unavailable: CatalogRef[];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A published course that is not private and has a price, as payments sell it. */
async function courseItem(context: TenantContext, id: string): Promise<SaleItem | null> {
  const sale = await coursePrice(context, id);
  if (!sale?.price || sale.status !== 'published' || sale.visibility === 'private') return null;
  return {
    kind: 'course',
    refId: sale.courseId,
    title: sale.title,
    amount: sale.price.amount,
    currency: sale.price.currency,
    installments: sale.price.installments,
  };
}

/**
 * The cart's items as they are sold now (ADR 0032): every price, title and availability is read again from its module,
 * so what the browser kept can never set a price. Items no longer for sale are left out and named.
 */
export async function saleItems(
  context: TenantContext,
  refs: readonly CatalogRef[],
): Promise<Cart> {
  const items: SaleItem[] = [];
  const unavailable: CatalogRef[] = [];
  // One read after another: they share the transaction's connection.
  for (const ref of refs) {
    const item =
      UUID.test(ref.id) && ref.kind === 'course' ? await courseItem(context, ref.id) : null;
    if (item) items.push(item);
    else unavailable.push({ kind: ref.kind, id: ref.id });
  }
  return { items, unavailable };
}

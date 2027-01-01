'use server';

import { saveProductMeetings } from '@openeduro/app';
import {
  ProductError,
  getProduct,
  lockBundles,
  setBundleItems,
  setProductStatus,
  updateProduct,
} from '@openeduro/products';
import {
  BUNDLE_ITEM_KINDS,
  PRODUCT_CURRENCIES,
  PRODUCT_LONG_DESCRIPTION_MAX_LENGTH,
  PRODUCT_STATUSES,
  type ProductKind,
} from '@openeduro/products/rules';
import { z } from 'zod';
import { managedPlatform, platformProfile, platformTimeZone } from '../../../../../../lib/platform';
import {
  bundleItemsChanged,
  meetingsPayload,
  productContent,
  productErrors,
  productPayload,
} from '../../../../../../lib/product-forms';
import { inProducts, UNEXPECTED, type ProductActionResult } from '../in-products';

// The server action of mockup ProductEditor (PLAN 3): it checks who asks and the shape of what the client sent,
// validates with the editor's own rules and calls the products module in one transaction. No business rules live
// here; the module checks everything again.

const ID = z.string().max(100);
/** Bundles hold 20 items at most; a longer list is not a form's. */
const ITEMS_MAX = 100;
const SAVE_INPUT = z.object({
  title: z.string(),
  slug: z.string(),
  description: z.string(),
  price: z.string().max(40),
  currency: z.enum(PRODUCT_CURRENCIES),
  compareAt: z.string().max(40),
  installments: z.string().max(10),
  leadMagnet: z.boolean(),
  requireConfirmation: z.boolean(),
  status: z.enum(PRODUCT_STATUSES),
  saleFrom: z.string().max(16),
  saleTo: z.string().max(16),
  longDescription: z.string().max(PRODUCT_LONG_DESCRIPTION_MAX_LENGTH),
  promoPrice: z.string().max(40),
  promoFrom: z.string().max(16),
  promoTo: z.string().max(16),
  meetingType: z.string().max(100),
  meetingCount: z.string().max(10),
  items: z
    .array(z.object({ kind: z.enum(BUNDLE_ITEM_KINDS), refId: z.string().max(100) }))
    .max(ITEMS_MAX),
});

/**
 * "Zapisz produkt": the fields, a bundle's items or a product's meetings, and the status, in one transaction. A product leaves "Aktywny"
 * before its fields change and becomes active after them, so a price or items saved with it count.
 */
export async function saveProductAction(
  productId: unknown,
  values: unknown,
): Promise<ProductActionResult> {
  const tenantId = await managedPlatform();
  const id = ID.safeParse(productId);
  const input = SAVE_INPUT.safeParse(values);
  if (!tenantId || !id.success || !input.success) return UNEXPECTED;
  const timeZone = platformTimeZone(await platformProfile(tenantId));
  const seen: { kind?: ProductKind } = {};
  return inProducts(
    tenantId,
    async (context) => {
      const product = await getProduct(context, id.data);
      if (!product) throw new ProductError('not-found');
      // Before the row's lock, in the order a delete takes them, so the two never wait on each other.
      if (product.kind === 'bundle') await lockBundles(context);
      seen.kind = product.kind;
      const fields = productErrors(input.data, productContent(product));
      if (Object.keys(fields).length > 0) return { ok: false, failure: { kind: 'fields', fields } };
      const { status, items } = input.data;
      const statusChanged = status !== product.status;
      if (statusChanged && status !== 'active') await setProductStatus(context, product.id, status);
      await updateProduct(context, product.id, productPayload(input.data, timeZone));
      if (
        product.kind === 'bundle' &&
        items.length > 0 &&
        bundleItemsChanged(items, product.items)
      ) {
        await setBundleItems(context, product.id, items);
      }
      const meetings = product.kind === 'meetings' ? meetingsPayload(input.data) : null;
      if (meetings) await saveProductMeetings(context, product.id, meetings);
      if (statusChanged && status === 'active') await setProductStatus(context, product.id, status);
      return { ok: true, value: null };
    },
    seen,
  );
}

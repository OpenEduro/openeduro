'use server';

import { usageGate } from '@openeduro/platform';
import { createProduct } from '@openeduro/products';
import { PRODUCT_KINDS } from '@openeduro/products/rules';
import { z } from 'zod';
import { registry } from '../../../../../../lib/db';
import { managedPlatform } from '../../../../../../lib/platform';
import { newProductErrors, newProductPayload } from '../../../../../../lib/product-forms';
import { inProducts, UNEXPECTED, type ProductActionResult } from '../in-products';

// The server action of the new product screen (PLAN 3): it checks who asks and the shape of what the client sent,
// validates with the form's own rules and calls `createProduct` with the usage gate (ADR 0018). No business rules
// live here.

const NEW_PRODUCT_INPUT = z.object({
  kind: z.enum(PRODUCT_KINDS),
  title: z.string(),
  slug: z.string(),
});

/** "Utwórz produkt": a draft of the chosen kind; answers with its id, so its editor opens. */
export async function createProductAction(values: unknown): Promise<ProductActionResult<string>> {
  const tenantId = await managedPlatform();
  const input = NEW_PRODUCT_INPUT.safeParse(values);
  if (!tenantId || !input.success) return UNEXPECTED;
  const fields = newProductErrors(input.data);
  if (Object.keys(fields).length > 0) return { ok: false, failure: { kind: 'fields', fields } };
  return inProducts(tenantId, async (context) => ({
    ok: true,
    value: await createProduct(context, usageGate(registry), newProductPayload(input.data)),
  }));
}

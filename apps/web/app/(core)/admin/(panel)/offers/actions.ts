'use server';

import { saveOffers } from '@openeduro/app';
import { withTenant } from '@openeduro/db';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { getOrm } from '../../../../../lib/db';
import { offerFailure, offersPayload } from '../../../../../lib/offer-forms';
import { managedPlatform } from '../../../../../lib/platform';

// "Oferty w koszyku" of the course settings and the product editor (PLAN 3, ADR 0034 D5): the shape is checked here,
// `saveOffers` of `@openeduro/app` checks the items, their prices and the limit. Owners and admins only.

export type OffersResult = { ok: true } | { ok: false; notice: 'invalid-offer' | 'unexpected' };

// Server actions are public endpoints: anything of another shape gets the generic failure.
const MAIN = z.object({ kind: z.enum(['course', 'product']), id: z.string().max(64) });
const ROWS = z
  .array(
    z.object({
      item: z.string().max(80),
      amount: z.string().max(40),
      description: z.string().max(400),
    }),
  )
  .max(2);

/** "Zapisz oferty": the offers of the course or product, replacing the earlier ones. */
export async function saveOffersAction(main: unknown, rows: unknown): Promise<OffersResult> {
  const tenantId = await managedPlatform();
  const parent = MAIN.safeParse(main);
  const input = ROWS.safeParse(rows);
  if (!tenantId || !parent.success || !input.success) return { ok: false, notice: 'unexpected' };
  try {
    await withTenant(await getOrm(), tenantId, (em) =>
      saveOffers({ em, tenantId }, parent.data, offersPayload(input.data)),
    );
    revalidatePath(
      parent.data.kind === 'course'
        ? `/admin/courses/${parent.data.id}/settings`
        : `/admin/products/${parent.data.id}`,
    );
    return { ok: true };
  } catch (error) {
    const notice = offerFailure(error);
    if (notice === 'unexpected') {
      console.error('Saving offers failed:', error instanceof Error ? error.name : 'unknown');
    }
    return { ok: false, notice };
  }
}

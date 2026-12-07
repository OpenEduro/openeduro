import { withTenant } from '@openeduro/db';
import type { TenantContext } from '@openeduro/platform';
import type { ProductKind } from '@openeduro/products/rules';
import { revalidatePath } from 'next/cache';
import { getOrm } from '../../../../../lib/db';
import { productFailure, type ProductFailure } from '../../../../../lib/product-forms';

// The common part of the product editor's server actions (PLAN 3, mockup ProductEditor). Server-only: imported by
// the actions, never by a client component.

export type ProductActionResult<T = null> =
  { ok: true; value: T } | { ok: false; failure: ProductFailure };

export const UNEXPECTED: ProductActionResult<never> = {
  ok: false,
  failure: { kind: 'notice', notice: 'unexpected' },
};

/**
 * Runs `work` for the platform in one tenant transaction; a refusal it answers (e.g. its fields) commits nothing it
 * did not write. A refusal of the module becomes its view (`seen.kind` picks the text of a product that cannot sell);
 * anything unexpected is logged by its kind only (CLAUDE.md invariant 11). The product screens are refreshed after a
 * change.
 */
export async function inProducts<T>(
  tenantId: string,
  work: (context: TenantContext) => Promise<ProductActionResult<T>>,
  seen: { kind?: ProductKind } = {},
): Promise<ProductActionResult<T>> {
  try {
    const result = await withTenant(await getOrm(), tenantId, (em) => work({ em, tenantId }));
    if (result.ok) revalidatePath('/admin/products', 'layout');
    return result;
  } catch (error) {
    const failure = productFailure(error, seen.kind);
    if (failure.kind === 'notice' && failure.notice === 'unexpected') {
      console.error('A products action failed:', error instanceof Error ? error.name : 'unknown');
    }
    return { ok: false, failure };
  }
}

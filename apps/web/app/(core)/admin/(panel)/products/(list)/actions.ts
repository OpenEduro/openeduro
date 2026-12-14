'use server';

import {
  CATALOG_STATUS_ACTIONS,
  changeCatalogStatus,
  deleteCatalogItem,
  duplicateCatalogItem,
  type CatalogItemRef,
  type DeleteRefusal,
} from '@openeduro/app';
import { withTenant } from '@openeduro/db';
import { usageGate, type TenantContext } from '@openeduro/platform';
import { deleteCatalogView, saveCatalogView } from '@openeduro/products';
import {
  CATALOG_VIEW_NAME_MAX_LENGTH,
  CATALOG_VIEW_QUERY_MAX_LENGTH,
} from '@openeduro/products/rules';
import { headers } from 'next/headers';
import { getTranslations } from 'next-intl/server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { getAuth } from '../../../../../../lib/auth';
import { getBus } from '../../../../../../lib/bus';
import { getOrm, registry } from '../../../../../../lib/db';
import { requirePlatform } from '../../../../../../lib/platform';
import { PRODUCTS_PATH } from '../../../../../../lib/product-list';
import {
  copyTitle,
  listFailure,
  type ListFailure,
} from '../../../../../../lib/product-list-actions';

// The server actions of the products list (ADR 0035): they check who asks and the shape of what the client sent, and
// call the composition of `@openeduro/app` in the tenant's transaction. No business rules live here.

export type ListActionResult<T = null> =
  { ok: true; value: T } | { ok: false; failure: ListFailure };

const UNEXPECTED = { ok: false, failure: { kind: 'notice', notice: 'unexpected' } } as const;

/** A bulk action takes one page of rows at most, with room to spare. */
const BULK_MAX = 100;
const REF = z.object({ kind: z.enum(['course', 'product']), id: z.uuid() });
const REFS = z.array(REF).min(1).max(BULK_MAX);

/** Who may change the catalog: the platform's owners and admins (as the editors). */
async function manager(): Promise<{ tenantId: string; userId: string } | null> {
  const { tenantId, session } = await requirePlatform();
  const allowed = await getAuth().canManageOrganization(await headers());
  return allowed ? { tenantId, userId: session.user.id } : null;
}

/** Runs `work` in one tenant transaction; a refusal of a module becomes what the list shows, logged by kind only. */
async function inCatalog<T>(
  tenantId: string,
  work: (context: TenantContext) => Promise<T>,
): Promise<ListActionResult<T>> {
  try {
    const value = await withTenant(await getOrm(), tenantId, (em) => work({ em, tenantId }));
    revalidatePath(PRODUCTS_PATH, 'layout');
    return { ok: true, value };
  } catch (error) {
    const failure = listFailure(error);
    if (failure.kind === 'notice' && failure.notice === 'unexpected') {
      console.error(
        'A products list action failed:',
        error instanceof Error ? error.name : 'unknown',
      );
    }
    return { ok: false, failure };
  }
}

/** "Duplikuj": a draft copy named "<title> (kopia)"; answers with the copy's id, so its editor can open. */
export async function duplicateItemAction(
  item: unknown,
  title: unknown,
): Promise<ListActionResult<string>> {
  const who = await manager();
  const ref = REF.safeParse(item);
  const name = z.string().min(1).max(200).safeParse(title);
  if (!who || !ref.success || !name.success) return UNEXPECTED;
  const t = await getTranslations('web.products.list.actions');
  return inCatalog(who.tenantId, (context) =>
    duplicateCatalogItem(context, usageGate(registry), ref.data, {
      title: copyTitle(name.data, t('copySuffix')),
    }),
  );
}

/** One row's result of a bulk action: what failed, and why. */
export interface BulkFailure {
  item: CatalogItemRef;
  failure: ListFailure;
}

/**
 * A status change of one row or of the selected ones: each row in its own transaction, so an empty product that
 * cannot be published does not keep the others back. Answers with the rows that failed.
 */
export async function changeStatusAction(
  items: unknown,
  action: unknown,
): Promise<ListActionResult<BulkFailure[]>> {
  const who = await manager();
  const refs = REFS.safeParse(items);
  const change = z.enum(CATALOG_STATUS_ACTIONS).safeParse(action);
  if (!who || !refs.success || !change.success) return UNEXPECTED;
  // Retiring is for products only; the bar does not send courses with it.
  if (change.data === 'retire' && refs.data.some((ref) => ref.kind === 'course')) return UNEXPECTED;
  const failures: BulkFailure[] = [];
  for (const ref of refs.data) {
    const result = await inCatalog(who.tenantId, (context) =>
      changeCatalogStatus(context, ref, change.data),
    );
    if (!result.ok) failures.push({ item: ref, failure: result.failure });
  }
  return { ok: true, value: failures };
}

/** "Usuń" after its confirmation: deleted, or the reason it cannot be (archive it instead). */
export async function deleteItemAction(
  item: unknown,
): Promise<ListActionResult<DeleteRefusal | null>> {
  const who = await manager();
  const ref = REF.safeParse(item);
  if (!who || !ref.success) return UNEXPECTED;
  const events = await getBus();
  return inCatalog(who.tenantId, (context) => deleteCatalogItem(context, events, ref.data));
}

const VIEW = z.object({
  name: z.string().trim().min(1).max(CATALOG_VIEW_NAME_MAX_LENGTH),
  query: z.string().max(CATALOG_VIEW_QUERY_MAX_LENGTH),
});

/** "Zapisz widok": the list's filters, search and sort under a name of the person's own; the same name replaces it. */
export async function saveViewAction(values: unknown): Promise<ListActionResult<string>> {
  const who = await manager();
  const view = VIEW.safeParse(values);
  if (!who || !view.success) return UNEXPECTED;
  return inCatalog(who.tenantId, (context) =>
    saveCatalogView(context, { userId: who.userId, ...view.data }),
  );
}

/** Removes one of the person's saved views. */
export async function deleteViewAction(viewId: unknown): Promise<ListActionResult> {
  const who = await manager();
  const id = z.uuid().safeParse(viewId);
  if (!who || !id.success) return UNEXPECTED;
  return inCatalog(who.tenantId, async (context) => {
    await deleteCatalogView(context, who.userId, id.data);
    return null;
  });
}

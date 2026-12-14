import type { TenantContext } from '@openeduro/platform';
import { CatalogView } from './entity';
import { ProductError, isId } from './errors';
import { CATALOG_VIEWS_MAX } from './rules';
import { CATALOG_VIEW_SCHEMA, type CatalogViewInput } from './schemas';

// A person's saved views of the products list (ADR 0035).

export interface CatalogViewSummary {
  id: string;
  name: string;
  /** The list's query string, as the screen saved it. */
  query: string;
}

/** Saves the view under its name, replacing the person's view of that name; at most 20 (`too-many-views`). */
export async function saveCatalogView(
  context: TenantContext,
  input: CatalogViewInput,
): Promise<string> {
  const { userId, name, query } = CATALOG_VIEW_SCHEMA.parse(input);
  const { em, tenantId } = context;
  // One person's saves run one after another: the count and the insert must not interleave.
  await em.execute('select pg_advisory_xact_lock(hashtextextended(?, 0))', [
    `products-views:${tenantId}:${userId}`,
  ]);
  const existing = await em.findOne(CatalogView, { userId, name });
  if (existing) {
    existing.query = query;
    await em.flush();
    return existing.id;
  }
  if ((await em.count(CatalogView, { userId })) >= CATALOG_VIEWS_MAX) {
    throw new ProductError('too-many-views');
  }
  const view = em.create(CatalogView, { tenantId, userId, name, query });
  await em.flush();
  return view.id;
}

/** The person's views, by name. */
export async function listCatalogViews(
  { em }: TenantContext,
  userId: string,
): Promise<CatalogViewSummary[]> {
  if (!isId(userId)) return [];
  const rows = await em.find(CatalogView, { userId }, { orderBy: { name: 'asc', id: 'asc' } });
  return rows.map(({ id, name, query }) => ({ id, name, query }));
}

/** Deletes one of the person's views; another person's view, or none, changes nothing. */
export async function deleteCatalogView(
  { em }: TenantContext,
  userId: string,
  id: string,
): Promise<void> {
  if (!isId(userId) || !isId(id)) return;
  await em.nativeDelete(CatalogView, { id, userId });
}

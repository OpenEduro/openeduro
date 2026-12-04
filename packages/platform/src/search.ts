import { assertTransactionTenant, type TenantContext } from './module';
import type { Registry } from './registry';

/** One result of a module's search: the web app turns `moduleId` + `kind` + `id` into a link (ADR 0023). */
export interface SearchHit {
  kind: string;
  id: string;
  title: string;
}

export interface SearchOptions {
  /** Most hits a module returns. */
  limit: number;
}

/**
 * A module's part of the panel search (`/admin/search`): what of the tenant's own data matches `query`, read inside
 * the tenant's transaction. `query` is plain text, trimmed and never empty; a module must not treat it as a pattern.
 */
export type ModuleSearch = (
  context: TenantContext,
  query: string,
  options: SearchOptions,
) => Promise<readonly SearchHit[]>;

export interface ModuleSearchResults {
  moduleId: string;
  hits: readonly SearchHit[];
}

/** Asks every installed module that can search, in dependency order; modules with no hits are left out. */
export async function searchModules(
  registry: Registry,
  context: TenantContext,
  query: string,
  { limit }: SearchOptions,
): Promise<ModuleSearchResults[]> {
  const term = query.trim();
  if (!term) return [];
  assertTransactionTenant(context, 'Search', "results are the transaction's tenant's own data");
  const results: ModuleSearchResults[] = [];
  // One after another: the modules share the transaction's connection.
  for (const module of registry.modules) {
    if (!module.search) continue;
    const hits = (await module.search(context, term, { limit })).slice(0, limit);
    if (hits.length > 0) results.push({ moduleId: module.id, hits });
  }
  return results;
}

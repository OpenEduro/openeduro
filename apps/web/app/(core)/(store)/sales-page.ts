import { salesPagePath } from '@openeduro/app';
import { withTenant } from '@openeduro/db';
import { redirect } from 'next/navigation';
import { getOrm } from '../../../lib/db';
import { currentSite } from '../../../lib/site';

type Search = Record<string, string | string[] | undefined>;

/**
 * Sends a visitor of a course's or a product's address to its published sales page, when it has one (ADR 0043). A
 * temporary redirect: once the page is unpublished, the address shows the item again. The query goes along, so a
 * campaign's link keeps its parameters.
 */
export async function toSalesPage(
  kind: 'course' | 'product',
  slug: string,
  search: Search,
): Promise<void> {
  const site = await currentSite();
  if (!site) return;
  const path = await withTenant(await getOrm(), site.tenantId, (em) =>
    salesPagePath({ em, tenantId: site.tenantId }, kind, slug),
  );
  if (!path) return;
  const query = new URLSearchParams(
    Object.entries(search).flatMap(([name, value]) =>
      [value ?? []].flat().map((each) => [name, each]),
    ),
  ).toString();
  redirect(query ? `${path}?${query}` : path);
}

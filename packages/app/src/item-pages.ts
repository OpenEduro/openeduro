import { listItemPages, type PageItem } from '@openeduro/pages';
import type { TenantContext } from '@openeduro/platform';

export const itemKey = (kind: PageItem['kind'], id: string) => `${kind}:${id}`;

/** The address of the published sales page of each course and product that has one (ADR 0043), by `itemKey`. */
export async function itemPagePaths(context: TenantContext): Promise<ReadonlyMap<string, string>> {
  return new Map(
    (await listItemPages(context)).map(({ kind, id, path }) => [itemKey(kind, id), path]),
  );
}

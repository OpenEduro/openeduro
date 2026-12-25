import { catalogRows } from '@openeduro/app';
import { withTenant } from '@openeduro/db';
import { getOrm } from './db';
import type { AccessOption } from './people';

/** The courses and products a creator can give access to, by title: whatever their status, archived ones left out. */
export async function accessOptions(tenantId: string): Promise<AccessOption[]> {
  const rows = await withTenant(await getOrm(), tenantId, (em) =>
    catalogRows({ em, tenantId }, { type: 'all', sort: 'name', dir: 'asc' }),
  );
  return rows.map(({ kind, id, title }) => ({ kind, id, title }));
}

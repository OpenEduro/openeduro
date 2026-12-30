import { withTenant } from '@openeduro/db';
import { getSeller } from '@openeduro/organization';
import { cache } from 'react';
import { getOrm } from './db';

/** Who sells on the platform, as its public pages' footer names them; null until the creator filled it in. */
export const publicSeller = cache(
  async (tenantId: string): Promise<{ name: string; taxId: string | null } | null> => {
    const seller = await withTenant(await getOrm(), tenantId, (em) => getSeller({ em, tenantId }));
    return seller ? { name: seller.name, taxId: seller.taxId } : null;
  },
);

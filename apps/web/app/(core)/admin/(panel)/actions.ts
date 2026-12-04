'use server';

import { withTenant } from '@openeduro/db';
import { hideSetupList } from '@openeduro/organization';
import { headers } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { getAuth } from '../../../../lib/auth';
import { getOrm } from '../../../../lib/db';
import { requirePlatform } from '../../../../lib/platform';

/** "Ukryj" on the dashboard's setup list, remembered for the platform (owners and admins only). */
export async function hideSetup(): Promise<void> {
  const { tenantId } = await requirePlatform();
  if (!(await getAuth().canManageOrganization(await headers()))) return;
  try {
    await withTenant(await getOrm(), tenantId, (em) => hideSetupList({ em, tenantId }));
  } catch (error) {
    // Hiding is cosmetic: the list simply stays. Only the error's kind is logged.
    console.error('Hiding the setup list failed:', error instanceof Error ? error.name : 'unknown');
    return;
  }
  revalidatePath('/admin');
}

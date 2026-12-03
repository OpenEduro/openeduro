import type { TenantContext } from '@openeduro/platform';
import { getProfile, type Profile } from './profile';
import { getSeller, type Seller } from './seller';

export interface OrganizationExport {
  profile: Profile;
  seller: Seller | null;
}

/** This module's part of the data export ("Eksport danych", mockup DataPrivacy). */
export async function exportOrganizationData(context: TenantContext): Promise<OrganizationExport> {
  return { profile: await getProfile(context), seller: await getSeller(context) };
}

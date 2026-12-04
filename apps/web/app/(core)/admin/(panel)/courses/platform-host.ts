import { headers } from 'next/headers';
import { getAuth } from '../../../../../lib/auth';
import { platformDomain } from '../../../../../lib/platform-domain';

/** The platform's own address, e.g. `anna.openeduro.app`: its address (the organization slug) on the domain. */
export async function platformHost(tenantId: string): Promise<string> {
  const organization = await getAuth().api.getFullOrganization({
    headers: await headers(),
    query: { organizationId: tenantId },
  });
  const domain = platformDomain();
  return organization ? `${organization.slug}.${domain}` : domain;
}

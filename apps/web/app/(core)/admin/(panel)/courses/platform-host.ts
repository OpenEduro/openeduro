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

/** The platform's own origin, e.g. `https://anna.openeduro.app`: the scheme of BETTER_AUTH_URL, `https:` without it. */
export async function platformOrigin(tenantId: string): Promise<string> {
  let protocol = 'https:';
  try {
    if (process.env.BETTER_AUTH_URL) protocol = new URL(process.env.BETTER_AUTH_URL).protocol;
  } catch {
    // An invalid BETTER_AUTH_URL fails elsewhere; links stay https.
  }
  return `${protocol}//${await platformHost(tenantId)}`;
}

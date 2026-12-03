import { tenantIdOf } from '@openeduro/auth';
import { withTenant } from '@openeduro/db';
import { getProfile, isSetUp, type Profile } from '@openeduro/organization';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { getOrm } from './db';
import { requireSession } from './session';

export const ONBOARDING_PATH = '/admin/onboarding';

/** The platform's onboarding profile, looked up once per request (React `cache`). */
export const platformProfile = cache(async (tenantId: string): Promise<Profile> =>
  withTenant(await getOrm(), tenantId, (em) => getProfile({ em, tenantId })),
);

/**
 * The signed-in creator's session and platform, or a redirect: to the login page without a session (ADR 0012), to
 * onboarding until the platform exists and its required steps are done (ADR 0014). Use it instead of
 * `requireSession()` in every panel layout, page and server action.
 */
export async function requirePlatform() {
  const session = await requireSession();
  const tenantId = tenantIdOf(session);
  if (!tenantId) redirect(ONBOARDING_PATH);
  const profile = await platformProfile(tenantId);
  if (!isSetUp(profile)) redirect(ONBOARDING_PATH);
  return { session, tenantId, profile };
}

import { STUDENT_ROLE, tenantIdOf } from '@openeduro/auth';
import { withTenant } from '@openeduro/db';
import { getProfile, isSetUp, type Profile } from '@openeduro/organization';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { getAuth } from './auth';
import { getOrm } from './db';
import { requireSession } from './session';

export const ONBOARDING_PATH = '/admin/onboarding';

/** The platform's onboarding profile, looked up once per request (React `cache`). */
export const platformProfile = cache(async (tenantId: string): Promise<Profile> =>
  withTenant(await getOrm(), tenantId, (em) => getProfile({ em, tenantId })),
);

/** The platform's name, as its public pages say it. */
export async function platformName(tenantId: string): Promise<string> {
  return (await getAuth().platformById(tenantId))?.name ?? '';
}

/** Whether the platform waits for its scheduled deletion (ADR 0015): its settings no longer change. */
export async function isClosing(tenantId: string): Promise<boolean> {
  return (await platformProfile(tenantId)).deletionDueAt !== null;
}

/** The platform's time zone for dates on screen and access ends; the installation's default until it is chosen. */
export function platformTimeZone(profile: Pick<Profile, 'timeZone'>): string {
  return profile.timeZone ?? process.env.DEFAULT_TIME_ZONE ?? 'Europe/Warsaw';
}

/** The student area's home (ADR 0028). */
export const STUDENT_AREA_PATH = '/learn';

/** The user's role on the platform, looked up once per request. */
const roleOn = cache(async (tenantId: string, userId: string) =>
  getAuth().memberRole(tenantId, userId),
);

/**
 * A student of the platform never sees the panel: they go to the platform's student area, on its own address
 * (ADR 0028). Their session lives on the address they signed in at, so they may have to sign in there again.
 */
export async function leaveIfStudent(tenantId: string, userId: string): Promise<void> {
  if ((await roleOn(tenantId, userId)) !== STUDENT_ROLE) return;
  const auth = getAuth();
  const platform = await auth.platformById(tenantId);
  redirect(`${platform ? auth.studentAreaOrigin(platform) : ''}${STUDENT_AREA_PATH}`);
}

/** Where a platform scheduled for deletion can still export its data or cancel (ADR 0015). */
export const DATA_SETTINGS_PATH = '/admin/settings/data';

/**
 * The signed-in creator's session and platform, or a redirect: to the login page without a session (ADR 0012), to
 * the student area for a student (ADR 0028), to onboarding until the platform exists and its required steps are done
 * (ADR 0014), and to the data settings while its deletion is scheduled (ADR 0015). Use it instead of
 * `requireSession()` in every panel layout, page and server action; only the screens that stay open during the
 * deletion pass `whileDeleting`.
 */
export async function requirePlatform(options: { whileDeleting?: boolean } = {}) {
  const session = await requireSession();
  const tenantId = tenantIdOf(session);
  if (!tenantId) redirect(ONBOARDING_PATH);
  await leaveIfStudent(tenantId, session.user.id);
  const profile = await platformProfile(tenantId);
  if (!isSetUp(profile)) redirect(ONBOARDING_PATH);
  if (profile.deletionDueAt && !options.whileDeleting) redirect(DATA_SETTINGS_PATH);
  return { session, tenantId, profile };
}

/**
 * The signed-in creator's platform when they may change it (owners and admins, like its settings), or null. Server
 * actions ask first, before they look at their input (ADR 0012).
 */
export async function managedPlatform(): Promise<string | null> {
  const { tenantId } = await requirePlatform();
  return (await getAuth().canManageOrganization(await headers())) ? tenantId : null;
}

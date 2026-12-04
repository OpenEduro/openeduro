import type { PlatformRef } from '@openeduro/auth';
import { withTenant } from '@openeduro/db';
import { fileUrl, getFile } from '@openeduro/files';
import { getProfile } from '@openeduro/organization';
import type { TenantContext } from '@openeduro/platform';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { getAuth } from './auth';
import { getOrm } from './db';
import { getStorage } from './media';
import { platformTimeZone } from './platform';
import { currentSession } from './session';

/** The logo's signed link outlives the page it is shown on; the next page gets a new one. */
const LOGO_URL_SECONDS = 6 * 60 * 60;

/** The platform a request's address serves, as its student area shows it (ADR 0028). */
export interface StudentPlatform {
  platform: PlatformRef;
  /** A deletion is scheduled: the student area is closed until it is cancelled (ADR 0015). */
  closed: boolean;
  /** #RRGGBB with AA contrast to white text, or null for the default colours. */
  brandColor: string | null;
  /** A signed link to the logo, or null to show the name's initial. */
  logoUrl: string | null;
  timeZone: string;
}

/**
 * The one place that maps a request to its platform: the Host header, as Better Auth reads it for the request's
 * links and cookies (`<address>.<PLATFORM_DOMAIN>`, or the app's own address for the installation's only platform).
 * An address that serves no platform is not found. Looked up once per request.
 */
export const studentPlatform = cache(async (): Promise<StudentPlatform> => {
  const platform = await getAuth().platformOfHost((await headers()).get('host') ?? '');
  if (!platform) notFound();
  return withTenant(await getOrm(), platform.id, async (em) => {
    const context = { em, tenantId: platform.id };
    const profile = await getProfile(context);
    return {
      platform,
      closed: profile.deletionDueAt !== null,
      brandColor: profile.brandColor,
      logoUrl: profile.logoFileId ? await logoUrl(context, profile.logoFileId) : null,
      timeZone: platformTimeZone(profile),
    };
  });
});

/** The logo is decoration: when its link cannot be made, the area shows the name's initial instead. */
async function logoUrl(context: TenantContext, fileId: string): Promise<string | null> {
  try {
    const file = await getFile(context, fileId);
    if (file?.status !== 'ready') return null;
    return await fileUrl(context, getStorage(), file.id, { expiresInSeconds: LOGO_URL_SECONDS });
  } catch (error) {
    console.error(
      'The platform logo link failed:',
      error instanceof Error ? error.name : 'unknown',
    );
    return null;
  }
}

type Session = NonNullable<Awaited<ReturnType<typeof currentSession>>>;

/**
 * Who visits the student area: nobody while the platform is closed (ADR 0015), else the session on this address and
 * the person's role on the platform (null when they are none of its people). Every student area page and action asks
 * this first, so a closed platform shows nothing of itself to anyone.
 */
export type StudentVisit =
  | { status: 'closed'; area: StudentPlatform }
  | { status: 'signed-out'; area: StudentPlatform }
  | { status: 'signed-in'; area: StudentPlatform; session: Session; role: string | null };

export async function studentVisitor(): Promise<StudentVisit> {
  const area = await studentPlatform();
  if (area.closed) return { status: 'closed', area };
  const session = await currentSession();
  if (!session) return { status: 'signed-out', area };
  const role = await getAuth().memberRole(area.platform.id, session.user.id);
  return { status: 'signed-in', area, session, role };
}

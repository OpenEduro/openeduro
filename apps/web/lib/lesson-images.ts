import { lessonImageUrl } from '@openeduro/app';
import { tenantIdOf } from '@openeduro/auth';
import { withTenant } from '@openeduro/db';
import { headers } from 'next/headers';
import { getAuth } from './auth';
import { getOrm } from './db';
import { lessonImagePlatform, lessonImageViewer } from './lesson-image-viewer';
import { getStorage } from './media';
import { platformProfile, platformTimeZone } from './platform';
import { currentSession } from './session';

/**
 * A short-lived signed link to a lesson's image for whoever asks (PLAN 2.3c, ADR 0031), or null: without a session,
 * a role on the platform or access to the lesson. `lessonImageUrl` (`@openeduro/app`) decides; this only finds the
 * platform and the person from the request.
 */
export async function lessonImageLink(lessonId: string, fileId: string): Promise<string | null> {
  const session = await currentSession();
  if (!session) return null;
  const auth = getAuth();
  const host = await auth.platformOfHost((await headers()).get('host') ?? '');
  const tenantId = lessonImagePlatform({
    hostPlatformId: host?.id ?? null,
    panelPlatformId: tenantIdOf(session),
  });
  if (!tenantId) return null;
  const profile = await platformProfile(tenantId);
  const viewer = lessonImageViewer(
    await auth.memberRole(tenantId, session.user.id),
    session.user.id,
    {
      closed: profile.deletionDueAt !== null,
      timeZone: platformTimeZone(profile),
    },
  );
  if (!viewer) return null;
  return withTenant(await getOrm(), tenantId, (em) =>
    lessonImageUrl({ em, tenantId }, getStorage(), viewer, lessonId, fileId),
  );
}

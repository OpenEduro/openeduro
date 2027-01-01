import {
  courseCertificates,
  getCourseCertificate,
  type CourseCertificates,
} from '@openeduro/certificates';
import { defaultCertificate, type CertificateSettings } from '@openeduro/certificates/rules';
import type { CertificateContent } from '@openeduro/certificates/texts';
import type { CourseDetail } from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import { DEFAULT_BRAND_COLOR } from '@openeduro/organization/rules';
import { getTranslations } from 'next-intl/server';
import { getAuth } from '../../../../../../../lib/auth';
import { calendarDay } from '../../../../../../../lib/calendar';
import { getOrm } from '../../../../../../../lib/db';
import { platformProfile, platformTimeZone } from '../../../../../../../lib/platform';
import { requireSession } from '../../../../../../../lib/session';

/** The facts of a made-up certificate: what the settings do not say. */
export type SampleFacts = Omit<
  CertificateContent,
  'heading' | 'issuer' | 'signer' | 'number' | 'expiresOn'
> & { color: string };

/** The course's certificate settings (what they would start as before the first save) and a sample to show them on. */
export async function loadCertificate(
  tenantId: string,
  course: CourseDetail,
): Promise<{
  settings: CertificateSettings;
  /** 0 before the first save. */
  revision: number;
  certificates: CourseCertificates;
  sample: SampleFacts;
}> {
  const auth = getAuth();
  const platform = await auth.platformById(tenantId);
  const { user } = await requireSession();
  const profile = await platformProfile(tenantId);
  const t = await getTranslations('web.certificates.editor');
  const { saved, certificates } = await withTenant(await getOrm(), tenantId, async (em) => ({
    saved: await getCourseCertificate({ em, tenantId }, course.id),
    certificates: await courseCertificates({ em, tenantId }, course.id),
  }));
  return {
    settings:
      saved?.settings ??
      defaultCertificate({
        title: course.title,
        issuer: platform?.name ?? '',
        signer: user.name,
      }),
    revision: saved?.revision ?? 0,
    certificates,
    sample: {
      language: course.language,
      name: t('sampleName'),
      courseTitle: course.title,
      issuedOn: calendarDay(new Date(), platformTimeZone(profile)),
      verifyUrl: `${platform ? auth.studentAreaOrigin(platform) : ''}/c/7KQ2…`,
      color: profile.brandColor ?? DEFAULT_BRAND_COLOR,
    },
  };
}

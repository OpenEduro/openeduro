import { getCertificate, type CertificateDetail } from '@openeduro/certificates';
import { verifyPath } from '@openeduro/certificates/rules';
import type { CertificateContent } from '@openeduro/certificates/texts';
import { withTenant } from '@openeduro/db';
import { getAuth } from './auth';
import { getOrm } from './db';
import type { Learner } from './learning';
import type { StudentPlatform } from './student-platform';

/** The learner's own certificate, whether or not they still have the course (ADR 0057, D9); null for anyone else's. */
export async function ownCertificate(
  learner: Learner,
  id: string,
): Promise<CertificateDetail | null> {
  const tenantId = learner.area.platform.id;
  const certificate = await withTenant(await getOrm(), tenantId, (em) =>
    getCertificate({ em, tenantId }, id),
  );
  return certificate?.userId === learner.user.id ? certificate : null;
}

/** What the certificate says, with the whole address of its verification page. */
export function certificateContent(
  certificate: CertificateDetail,
  { platform }: StudentPlatform,
): CertificateContent {
  const { language, name, heading, courseTitle, issuer, signer, number, issuedOn, expiresOn } =
    certificate;
  return {
    language,
    name,
    heading,
    courseTitle,
    issuer,
    signer,
    number,
    issuedOn,
    expiresOn,
    verifyUrl: `${getAuth().studentAreaOrigin(platform)}${verifyPath(certificate.code)}`,
  };
}

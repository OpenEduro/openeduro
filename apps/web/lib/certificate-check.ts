import {
  certificateByCode,
  certificateByNumber,
  type CertificateDetail,
} from '@openeduro/certificates';
import {
  certificateStatus,
  initialsOf,
  type CertificateStatus,
} from '@openeduro/certificates/rules';
import { withTenant } from '@openeduro/db';
import { calendarDay } from './calendar';
import { getOrm } from './db';
import type { StudentPlatform } from './student-platform';

/** What the verification tells: a whole name by the link, initials by the number (D7). Never why one was revoked. */
export interface Verified {
  status: CertificateStatus;
  name: string;
  courseTitle: string;
  issuer: string;
  number: string;
  /** `YYYY-MM-DD`, as all the days here. */
  issuedOn: string;
  expiresOn: string | null;
  revokedOn: string | null;
}

/** What anyone may read of a certificate of this platform (ADR 0057, D7); null when there is none. */
export async function checkCertificate(
  area: StudentPlatform,
  by: { code: string } | { number: string },
): Promise<Verified | null> {
  const tenantId = area.platform.id;
  const byCode = 'code' in by;
  const certificate = await withTenant(
    await getOrm(),
    tenantId,
    (em): Promise<CertificateDetail | null> =>
      byCode
        ? certificateByCode({ em, tenantId }, by.code)
        : certificateByNumber({ em, tenantId }, by.number),
  );
  if (!certificate) return null;
  const { name, courseTitle, issuer, number, issuedOn, expiresOn, revokedAt } = certificate;
  return {
    status: certificateStatus(certificate, calendarDay(new Date(), area.timeZone)),
    // Numbers follow one another: a name would let anyone list the platform's students.
    name: byCode ? name : initialsOf(name),
    courseTitle,
    issuer,
    number,
    issuedOn,
    expiresOn,
    revokedOn: revokedAt && calendarDay(revokedAt, area.timeZone),
  };
}

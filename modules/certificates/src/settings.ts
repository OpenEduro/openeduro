import type { InferEntity } from '@mikro-orm/core';
import { getCourse } from '@openeduro/courses';
import type { TenantContext } from '@openeduro/platform';
import { CertificateTemplateSettings } from './entity';
import { CertificateError, isId } from './errors';
import type { CertificateIssuing, CertificateSettings, CertificateTemplate } from './rules';
import { SAVE_CERTIFICATE_SETTINGS_SCHEMA, type SaveCertificateSettingsInput } from './schemas';

export interface CourseCertificate {
  courseId: string;
  settings: CertificateSettings;
  revision: number;
}

const detailOf = (row: InferEntity<typeof CertificateTemplateSettings>): CourseCertificate => ({
  courseId: row.courseId,
  settings: {
    enabled: row.enabled,
    template: row.template as CertificateTemplate,
    heading: row.heading,
    issuer: row.issuer,
    signer: row.signer,
    prefix: row.prefix,
    validMonths: row.validMonths ?? null,
    issuing: row.issuing as CertificateIssuing,
  },
  revision: row.revision,
});

/** The course's certificate settings; null before the first save. */
export async function getCourseCertificate(
  { em }: TenantContext,
  courseId: string,
): Promise<CourseCertificate | null> {
  const row = isId(courseId) ? await em.findOne(CertificateTemplateSettings, { courseId }) : null;
  return row && detailOf(row);
}

/** Saves the settings and answers with their new revision. Issued certificates stay as they are (D6). */
export async function saveCourseCertificate(
  context: TenantContext,
  courseId: string,
  input: SaveCertificateSettingsInput,
): Promise<number> {
  const { revision, ...settings } = SAVE_CERTIFICATE_SETTINGS_SCHEMA.parse(input);
  if (!(await getCourse(context, courseId))) throw new CertificateError('not-found');
  const { em, tenantId } = context;
  // Two first saves at once would both create the settings.
  await em.execute('select pg_advisory_xact_lock(hashtextextended(?, 0))', [
    `certificate-settings:${tenantId}:${courseId}`,
  ]);
  const row = await em.findOne(CertificateTemplateSettings, { courseId }, { refresh: true });
  if ((row?.revision ?? 0) !== revision) throw new CertificateError('conflict');
  const next = revision + 1;
  if (row) em.assign(row, { ...settings, revision: next });
  else em.create(CertificateTemplateSettings, { tenantId, courseId, ...settings, revision: next });
  await em.flush();
  return next;
}

/** Gives a new copy of a course the certificate settings of its source, without the issued certificates (D10). */
export async function copyCourseCertificate(
  context: TenantContext,
  { sourceId, copyId }: { sourceId: string; copyId: string },
): Promise<void> {
  const source = await getCourseCertificate(context, sourceId);
  if (source) await saveCourseCertificate(context, copyId, { ...source.settings, revision: 0 });
}

/** The certificate settings of every course, for the export of data (ADR 0015). */
export async function exportCourseCertificates({
  em,
}: TenantContext): Promise<CourseCertificate[]> {
  return (await em.find(CertificateTemplateSettings, {}, { orderBy: { courseId: 'asc' } })).map(
    detailOf,
  );
}

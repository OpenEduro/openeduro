import { certificateStatus } from '@openeduro/certificates/rules';
import { Alert } from '@openeduro/ui';
import type { Metadata } from 'next';
import { getFormatter, getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { calendarDay } from '../../../../../lib/calendar';
import { dayDate, linkedInUrl, ownCertificatePath } from '../../../../../lib/certificate-forms';
import { learnerVisit } from '../../../../../lib/learning';
import { LEARN_HOME } from '../../../../../lib/learning-view';
import { certificateContent, ownCertificate } from '../../../../../lib/student-certificate';
import { CertificateView } from '../../../certificate-view';
import { PageHeading } from '../../learning-parts';
import { PlatformClosed, PlatformNoAccess } from '../../platform-frame';
import { StudentShell } from '../../student-shell';
import { CertificateActions } from './certificate-actions';

type Params = Promise<{ id: string }>;

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('web.learn.certificates'))('one') };
}

/** Mockup `StudentCertificate`, "zdobyty" (ADR 0057): the certificate, its PDF, LinkedIn and the link that proves it. */
export default async function StudentCertificatePage({ params }: { params: Params }) {
  const { id } = await params;
  const visit = await learnerVisit(ownCertificatePath(id));
  if (visit.status === 'closed') return <PlatformClosed area={visit.area} />;
  if (visit.status === 'outsider')
    return <PlatformNoAccess area={visit.area} email={visit.email} />;
  const { learner } = visit;
  const certificate = await ownCertificate(learner, id);
  if (!certificate) notFound();
  const t = await getTranslations('web.learn.certificates');
  const format = await getFormatter();
  const content = certificateContent(certificate, learner.area);
  const { timeZone } = learner.area;
  const status = certificateStatus(certificate, calendarDay(new Date(), timeZone));
  return (
    <StudentShell area={learner.area} user={learner.user} section="courses">
      <PageHeading
        backLabel={t('back')}
        crumbs={[{ label: t('myCourses'), href: LEARN_HOME }, { label: t('one') }]}
        title={certificate.courseTitle}
      />
      {certificate.revokedAt ? (
        <Alert tone="error">
          {t('revoked', {
            date: format.dateTime(certificate.revokedAt, { dateStyle: 'long', timeZone }),
          })}
        </Alert>
      ) : null}
      {status === 'expired' && certificate.expiresOn ? (
        <Alert tone="info">
          {t('expired', {
            date: format.dateTime(dayDate(certificate.expiresOn), {
              dateStyle: 'long',
              timeZone: 'UTC',
            }),
          })}
        </Alert>
      ) : null}
      <div className="flex max-w-4xl flex-col gap-4">
        <CertificateView
          template={certificate.template}
          color={certificate.color}
          content={content}
        />
        {certificate.revokedAt ? null : (
          <CertificateActions
            pdfHref={`${ownCertificatePath(certificate.id)}/pdf`}
            linkedInHref={linkedInUrl(certificate, content.verifyUrl)}
            verifyUrl={content.verifyUrl}
          />
        )}
      </div>
    </StudentShell>
  );
}

import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { loadCourse } from '../course';
import { CertificateEditor } from './certificate-editor';
import { loadCertificate } from './load';

type Params = Promise<{ courseId: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { course } = await loadCourse((await params).courseId);
  const t = await getTranslations('web.courses.header');
  return { title: `${t('certificate')} · ${course.title}` };
}

/**
 * Mockup `CertificateEditor`, tab "Certyfikat" (ADR 0057): what the course's certificate looks like, when it is issued
 * and who still waits for one.
 */
export default async function CourseCertificatePage({ params }: { params: Params }) {
  const { tenantId, course } = await loadCourse((await params).courseId);
  return <CertificateEditor course={course} {...await loadCertificate(tenantId, course)} />;
}

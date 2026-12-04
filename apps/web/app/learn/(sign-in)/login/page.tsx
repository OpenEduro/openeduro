import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { redirect } from 'next/navigation';
import { studentLinkNotice } from '../../../../lib/auth-forms';
import { STUDENT_AREA_PATH } from '../../../../lib/platform';
import { studentPlatform, studentVisitor } from '../../../../lib/student-platform';
import { AuthCard, firstParam, type SearchParams } from '../../../(auth)/auth-page';
import { ClosedNotice } from '../../platform-frame';
import { StudentLoginForm } from './student-login-form';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.learn.login');
  return { title: t('title') };
}

/**
 * Mockup `StudentLogin` without "Nie masz dostępu? Zobacz kursy" (the storefront comes in Phase 3). A sign-in link
 * that was used or has expired comes back here with `?error=…`. Someone already signed in here goes to their courses.
 */
export default async function StudentLoginPage({ searchParams }: { searchParams: SearchParams }) {
  const area = await studentPlatform();
  if (area.closed) return <ClosedNotice />;
  const notice = studentLinkNotice(firstParam((await searchParams).error));
  if (!notice && (await studentVisitor(area.platform.id))?.role) redirect(STUDENT_AREA_PATH);
  const t = await getTranslations('web.learn.login');
  return (
    <AuthCard title={t('title')} subtitle={t('subtitle', { platform: area.platform.name })}>
      <StudentLoginForm initialNotice={notice} />
    </AuthCard>
  );
}

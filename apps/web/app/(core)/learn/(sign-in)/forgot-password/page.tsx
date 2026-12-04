import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { studentVisitor } from '../../../../../lib/student-platform';
import { AuthCard, BackToLogin } from '../../../(auth)/auth-page';
import { ForgotPasswordForm } from '../../../(auth)/forgot-password/forgot-password-form';
import { ClosedNotice } from '../../platform-frame';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.auth.forgot');
  return { title: t('title') };
}

/**
 * The creator's ForgotPassword screen in the platform's brand: a student gets the reset email in the platform's name,
 * with a link back to this address (ADR 0028).
 */
export default async function StudentForgotPasswordPage() {
  if ((await studentVisitor()).status === 'closed') return <ClosedNotice />;
  const t = await getTranslations('web.auth');
  return (
    <>
      <AuthCard title={t('forgot.title')} subtitle={t('forgot.subtitle')}>
        <ForgotPasswordForm newPasswordPath="/learn/new-password" />
      </AuthCard>
      <BackToLogin label={t('backToLogin')} href="/learn/login" />
    </>
  );
}

import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { studentVisitor } from '../../../../../lib/student-platform';
import { AuthCard, BackToLogin, firstParam, type SearchParams } from '../../../(auth)/auth-page';
import { NewPasswordForm } from '../../../(auth)/new-password/new-password-form';
import { ClosedNotice } from '../../platform-frame';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.auth.newPassword');
  return { title: t('title') };
}

/**
 * The creator's NewPassword screen in the platform's brand: the student's reset link lands here with `?token=…`, or
 * with `?error=INVALID_TOKEN` when it was used or has expired. No Referer leaves this page (next.config.ts).
 */
export default async function StudentNewPasswordPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  if ((await studentVisitor()).status === 'closed') return <ClosedNotice />;
  const params = await searchParams;
  const t = await getTranslations('web.auth');
  return (
    <>
      <AuthCard title={t('newPassword.title')}>
        <NewPasswordForm
          token={firstParam(params.token)}
          expired={firstParam(params.error) !== undefined}
          forgotPasswordPath="/learn/forgot-password"
          loginPath="/learn/login"
        />
      </AuthCard>
      <BackToLogin label={t('backToLogin')} href="/learn/login" />
    </>
  );
}

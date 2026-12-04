import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { AuthCard, BackToLogin } from '../auth-page';
import { ForgotPasswordForm } from './forgot-password-form';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.auth.forgot');
  return { title: t('title') };
}

/** Mockup `ForgotPassword`. */
export default async function ForgotPasswordPage() {
  const t = await getTranslations('web.auth');
  return (
    <>
      <AuthCard title={t('forgot.title')} subtitle={t('forgot.subtitle')}>
        <ForgotPasswordForm />
      </AuthCard>
      <BackToLogin label={t('backToLogin')} />
    </>
  );
}

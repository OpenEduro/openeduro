import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { AuthCard, BackToLogin, firstParam, type SearchParams } from '../auth-page';
import { NewPasswordForm } from './new-password-form';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.auth.newPassword');
  return { title: t('title') };
}

/**
 * Mockup `NewPassword`. The reset link lands here with `?token=…`, or with `?error=INVALID_TOKEN` when it was used
 * or has expired. The token is in the URL, so these pages send no Referer (next.config.ts).
 */
export default async function NewPasswordPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const t = await getTranslations('web.auth');
  return (
    <>
      <AuthCard title={t('newPassword.title')}>
        <NewPasswordForm
          token={firstParam(params.token)}
          expired={firstParam(params.error) !== undefined}
        />
      </AuthCard>
      <BackToLogin label={t('backToLogin')} />
    </>
  );
}

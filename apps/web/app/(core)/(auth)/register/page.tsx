import { Link } from '@openeduro/ui';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { redirect } from 'next/navigation';
import { googleSignInEnabled } from '../../../../lib/auth';
import { PANEL } from '../../../../lib/request-path';
import { currentSession } from '../../../../lib/session';
import { AuthCard, TEXT_LINK } from '../auth-page';
import { RegisterForm } from './register-form';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.auth.register');
  return { title: t('title') };
}

/** Mockup `Register`; a signed-in user goes to the panel instead. */
export default async function RegisterPage() {
  if (await currentSession()) redirect(PANEL);
  const t = await getTranslations('web.auth');
  return (
    <>
      <AuthCard title={t('register.title')} subtitle={t('subtitle')}>
        <RegisterForm google={googleSignInEnabled()} />
      </AuthCard>
      <p className="text-sm text-text-secondary">
        {t('register.hasAccount')}{' '}
        <Link href="/login" className={TEXT_LINK}>
          {t('register.login')}
        </Link>
      </p>
    </>
  );
}

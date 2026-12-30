import { Link } from '@openeduro/ui';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { redirect } from 'next/navigation';
import { getAuth, googleSignInEnabled } from '../../../../lib/auth';
import { PANEL } from '../../../../lib/request-path';
import { currentSession } from '../../../../lib/session';
import { AuthCard, BackToLogin, TEXT_LINK } from '../auth-page';
import { RegisterForm } from './register-form';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.auth.register');
  return { title: (await getAuth().canSignUp()) ? t('title') : t('closed.title') };
}

/**
 * Mockup `Register`; a signed-in user goes to the panel instead. Once the installation has its platform, the page says
 * that sign-up is closed (ADR 0047).
 */
export default async function RegisterPage() {
  if (await currentSession()) redirect(PANEL);
  const t = await getTranslations('web.auth');
  if (!(await getAuth().canSignUp())) {
    return (
      <>
        <AuthCard title={t('register.closed.title')} subtitle={t('subtitle')}>
          <p>{t('register.closed.text')}</p>
        </AuthCard>
        <BackToLogin label={t('backToLogin')} />
      </>
    );
  }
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

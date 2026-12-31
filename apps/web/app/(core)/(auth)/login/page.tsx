import { Link } from '@openeduro/ui';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { redirect } from 'next/navigation';
import { getAuth, googleSignInEnabled } from '../../../../lib/auth';
import { loginNotice } from '../../../../lib/auth-forms';
import { loginCallback } from '../../../../lib/login-callback';
import { currentSession } from '../../../../lib/session';
import { AuthCard, firstParam, TEXT_LINK, type SearchParams } from '../auth-page';
import { LoginForm } from './login-form';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.auth.login');
  return { title: t('title') };
}

/**
 * Mockup `Login`. A signed-in user goes straight to where the login would have taken them, unless a link brought a
 * notice (e.g. the verification link of another account), which must not disappear unexplained.
 */
export default async function LoginPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const callbackURL = loginCallback(params.callbackURL);
  const signUpOpen = await getAuth().canSignUp();
  const notice = loginNotice({
    signUpOpen,
    verified: firstParam(params.verified),
    error: firstParam(params.error),
  });
  if (!notice && (await currentSession())) redirect(callbackURL);
  const t = await getTranslations('web.auth');
  return (
    <>
      <AuthCard title={t('login.title')} subtitle={t('subtitle')}>
        <LoginForm
          callbackURL={callbackURL}
          google={googleSignInEnabled()}
          initialNotice={notice}
        />
      </AuthCard>
      {signUpOpen ? (
        <p className="text-sm text-text-secondary">
          {t('login.noAccount')}{' '}
          <Link href="/register" className={TEXT_LINK}>
            {t('login.register')}
          </Link>
        </p>
      ) : null}
    </>
  );
}

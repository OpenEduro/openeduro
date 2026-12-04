import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { redirect } from 'next/navigation';
import { loginCallback } from '../../../../../lib/login-callback';
import { currentSession } from '../../../../../lib/session';
import { AuthCard, type SearchParams } from '../../auth-page';
import { TwoFactorForm } from './two-factor-form';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.twoFactorLogin');
  return { title: t('title') };
}

/**
 * The second sign-in step for accounts with two-step verification (PLAN 1.7; no mockup, built like `Login`). Better
 * Auth keeps the pending sign-in in a short-lived cookie; the form says so when it is gone.
 */
export default async function TwoFactorLoginPage({ searchParams }: { searchParams: SearchParams }) {
  const callbackURL = loginCallback((await searchParams).callbackURL);
  if (await currentSession()) redirect(callbackURL);
  const t = await getTranslations('web.twoFactorLogin');
  return (
    <AuthCard title={t('title')} subtitle={t('subtitle')}>
      <TwoFactorForm callbackURL={callbackURL} />
    </AuthCard>
  );
}

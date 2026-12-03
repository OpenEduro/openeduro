import { listUserSessions } from '@openeduro/auth';
import { PANEL_LOCALES } from '@openeduro/auth/rules';
import type { Metadata } from 'next';
import { getFormatter, getLocale, getTranslations } from 'next-intl/server';
import { cookies, headers } from 'next/headers';
import { getAuth, googleSignInEnabled } from '../../../../lib/auth';
import { requirePlatform } from '../../../../lib/platform';
import { SHORTCUTS_COOKIE, shortcutsEnabled } from '../../../../lib/shortcuts';
import { parseTheme, THEME_COOKIE } from '../../../../lib/theme';
import { describeUserAgent } from '../../../../lib/user-agent';
import { SignOutButton } from '../../onboarding/sign-out-button';
import { AccountForm } from './account-form';
import { GoogleSection } from './google-section';
import { SessionsSection } from './sessions-section';
import { TwoFactorSection } from './two-factor-section';

function panelLocale(value: string): (typeof PANEL_LOCALES)[number] {
  return PANEL_LOCALES.find((locale) => locale === value) ?? 'pl';
}

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.account');
  return { title: t('title') };
}

/** Mockup `Account`: profile, password, two-step verification, Google and sessions (PLAN 1.7). */
export default async function AccountPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // Open during a scheduled deletion too: the only way to sign out or secure the account.
  const { session } = await requirePlatform({ whileDeleting: true });
  const t = await getTranslations('web.account');
  const format = await getFormatter();
  const requestHeaders = await headers();
  const accounts = await getAuth().api.listUserAccounts({ headers: requestHeaders });
  const hasPassword = accounts.some((account) => account.providerId === 'credential');
  const googleConnected =
    googleSignInEnabled() && accounts.some((account) => account.providerId === 'google');
  const sessions = await listUserSessions(getAuth(), session.user.id, session.session.id);
  const user = session.user as typeof session.user & {
    locale?: string | null;
    twoFactorEnabled?: boolean | null;
  };
  const query = await searchParams;
  const jar = await cookies();
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{t('title')}</h1>
          <p className="text-text-secondary">{user.name}</p>
        </div>
        <SignOutButton />
      </div>
      <AccountForm
        initial={{
          name: user.name,
          email: user.email,
          // Without a stored choice the select shows the language the panel is in right now.
          locale: panelLocale(user.locale ?? (await getLocale())),
          theme: parseTheme(jar.get(THEME_COOKIE)?.value),
          shortcuts: shortcutsEnabled(jar.get(SHORTCUTS_COOKIE)?.value),
        }}
        emailChanged={query.email === 'changed'}
      />
      <TwoFactorSection
        enabled={user.twoFactorEnabled === true}
        hasPassword={hasPassword}
        googleConnected={googleConnected}
      />
      {googleSignInEnabled() ? (
        <GoogleSection
          connected={googleConnected}
          hasPassword={hasPassword}
          linkFailed={query.google === 'failed'}
        />
      ) : null}
      <SessionsSection
        sessions={sessions.map((listed) => ({
          id: listed.id,
          device: describeUserAgent(listed.userAgent),
          lastActive: format.dateTime(listed.lastActiveAt, {
            dateStyle: 'medium',
            timeStyle: 'short',
          }),
          current: listed.current,
        }))}
      />
    </div>
  );
}

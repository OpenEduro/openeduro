import { tenantIdOf } from '@openeduro/auth';
import { isSetUp, timeZones } from '@openeduro/organization';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { getAuth } from '../../../lib/auth';
import type { AboutValues, PlatformValues } from '../../../lib/onboarding-forms';
import { platformProfile } from '../../../lib/platform';
import { platformDomain } from '../../../lib/platform-domain';
import { requireSession } from '../../../lib/session';
import { OnboardingWizard } from './onboarding-wizard';
import { SignOutButton } from './sign-out-button';

const PRODUCT_NAME = 'OpenEduro';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.onboarding');
  return { title: t('title') };
}

/** Mockups Onboarding1–8: the setup wizard, outside the panel's shell (ADR 0014). */
export default async function OnboardingPage() {
  const session = await requireSession();
  const tenantId = tenantIdOf(session);
  const frame = (content: ReactNode) => <Frame email={session.user.email}>{content}</Frame>;

  if (!tenantId) {
    // The open-source app has one platform per installation (ADR 0002); later users wait for an invitation.
    if (!(await getAuth().canCreateOrganization(session.user.id))) return frame(<Blocked />);
    return frame(
      <OnboardingWizard
        start="about"
        domain={platformDomain()}
        timeZones={timeZones()}
        platform={null}
        about={null}
      />,
    );
  }

  const profile = await platformProfile(tenantId);
  if (isSetUp(profile)) redirect('/admin');
  const requestHeaders = await headers();
  // Only owners and admins can finish the setup; other members (or a removed one) wait for them.
  if (!(await getAuth().canManageOrganization(requestHeaders))) return frame(<NotReady />);
  const organization = await getAuth().api.getFullOrganization({
    headers: requestHeaders,
    query: { organizationId: tenantId },
  });
  const platform: PlatformValues | null = organization
    ? { name: organization.name, address: organization.slug }
    : null;
  const about: AboutValues | null = profile.role
    ? {
        role: profile.role,
        roleOther: profile.roleOther ?? '',
        offers: profile.offers,
        origin: profile.origin ?? 'new',
      }
    : null;
  return frame(
    <OnboardingWizard
      start="locale"
      domain={platformDomain()}
      timeZones={timeZones()}
      platform={platform}
      about={about}
    />,
  );
}

function Frame({ email, children }: { email: string; children: ReactNode }) {
  return (
    <div className="min-h-screen bg-surface text-text-primary">
      <header className="flex h-16 items-center gap-3 border-b border-border px-4 sm:px-8">
        <span
          aria-hidden="true"
          className="flex size-8 items-center justify-center rounded-lg bg-primary font-bold text-primary-foreground"
        >
          {PRODUCT_NAME.charAt(0)}
        </span>
        <span className="font-medium text-text-secondary">{PRODUCT_NAME}</span>
        <div className="ml-auto flex items-center gap-2 text-sm text-text-secondary">
          <span className="hidden sm:inline">{email}</span>
          <SignOutButton />
        </div>
      </header>
      <main className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-8">{children}</main>
    </div>
  );
}

async function NotReady() {
  const t = await getTranslations('web.onboarding.notReady');
  return (
    <div className="mx-auto flex max-w-xl flex-col gap-3">
      <h1 className="text-2xl font-semibold">{t('title')}</h1>
      <p className="text-text-secondary">{t('description')}</p>
    </div>
  );
}

async function Blocked() {
  const t = await getTranslations('web.onboarding.blocked');
  return (
    <div className="mx-auto flex max-w-xl flex-col gap-3">
      <h1 className="text-2xl font-semibold">{t('title')}</h1>
      <p className="text-text-secondary">{t('description')}</p>
    </div>
  );
}

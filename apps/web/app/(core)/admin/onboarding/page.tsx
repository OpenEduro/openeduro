import { tenantIdOf } from '@openeduro/auth';
import { withTenant } from '@openeduro/db';
import { getSeller, isSetUp, timeZones } from '@openeduro/organization';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { getAuth } from '../../../../lib/auth';
import { getOrm } from '../../../../lib/db';
import type { AboutValues, PlatformValues } from '../../../../lib/onboarding-forms';
import { paymentNoticeOf } from '../../../../lib/payment-forms';
import { currentPaymentSettings, getPaymentDeps } from '../../../../lib/payments';
import { DATA_SETTINGS_PATH, leaveIfStudent, platformProfile } from '../../../../lib/platform';
import { platformDomain } from '../../../../lib/platform-domain';
import { requireSession } from '../../../../lib/session';
import { NO_STRIPE_ACCOUNT } from '../payments-ui';
import { logoView } from './logo-view';
import { OnboardingWizard } from './onboarding-wizard';
import { SignOutButton } from './sign-out-button';

const PRODUCT_NAME = 'OpenEduro';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.onboarding');
  return { title: t('title') };
}

/** Steps the dashboard's setup list can open on their own once the platform is set up (ADR 0014). */
const SINGLE_STEPS = new Set(['brand', 'invoice', 'payments'] as const);
type SingleStep = 'brand' | 'invoice' | 'payments';

function singleStep(value: string | string[] | undefined): SingleStep | undefined {
  return SINGLE_STEPS.has(value as SingleStep) ? (value as SingleStep) : undefined;
}

/**
 * Mockups Onboarding1–8: the setup wizard, outside the panel's shell (ADR 0014). With `?step=brand|invoice|payments`
 * a set-up platform gets that one step, opened from the dashboard's "Dokończ konfigurację" list or on the way back
 * from Stripe's onboarding (PLAN 3).
 */
export default async function OnboardingPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requireSession();
  const tenantId = tenantIdOf(session);
  const frame = (content: ReactNode) => <Frame email={session.user.email}>{content}</Frame>;
  const query = await searchParams;
  const connect = getPaymentDeps().connect;
  const shared = {
    domain: platformDomain(),
    timeZones: timeZones(),
    paymentNotice: paymentNoticeOf(query.notice),
  };

  if (!tenantId) {
    // The open-source app has one platform per installation (ADR 0002); later users wait for an invitation.
    if (!(await getAuth().canCreateOrganization(session.user.id))) return frame(<Blocked />);
    return frame(
      <OnboardingWizard
        {...shared}
        start="about"
        platform={null}
        about={null}
        brandColor={null}
        logo={null}
        seller={null}
        payments={{ ...NO_STRIPE_ACCOUNT, connect }}
      />,
    );
  }

  // A student of the platform has nothing to set up here (ADR 0028).
  await leaveIfStudent(tenantId, session.user.id);
  const profile = await platformProfile(tenantId);
  // A platform waiting for its deletion is closed, its setup included (ADR 0015).
  if (profile.deletionDueAt) redirect(DATA_SETTINGS_PATH);
  const only = singleStep(query.step);
  if (isSetUp(profile) && !only) redirect('/admin');
  const requestHeaders = await headers();
  // Only owners and admins can change the setup; other members (or a removed one) wait for them.
  if (!(await getAuth().canManageOrganization(requestHeaders))) {
    return isSetUp(profile) ? redirect('/admin') : frame(<NotReady />);
  }
  const organization = await getAuth().api.getFullOrganization({
    headers: requestHeaders,
    query: { organizationId: tenantId },
  });
  const { seller, logo, payments } = await withTenant(await getOrm(), tenantId, async (em) => {
    const context = { em, tenantId };
    return {
      seller: await getSeller(context),
      logo: profile.logoFileId ? await logoView(context, profile.logoFileId) : null,
      payments: await currentPaymentSettings(context),
    };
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
      {...shared}
      start="locale"
      {...(isSetUp(profile) && only ? { only } : {})}
      platform={platform}
      about={about}
      brandColor={profile.brandColor}
      logo={logo}
      payments={{ ...payments, connect }}
      seller={
        seller
          ? {
              kind: seller.kind,
              name: seller.name,
              taxId: seller.taxId ?? '',
              // A private seller's "exempt" is implied, not chosen: switching to a business asks again.
              vatStatus: seller.kind === 'private' ? '' : seller.vatStatus,
              street: seller.street,
              postalCode: seller.postalCode,
              city: seller.city,
            }
          : null
      }
    />,
  );
}

function Frame({ email, children }: { email: string; children: ReactNode }) {
  return (
    <div className="min-h-screen bg-background text-text-primary">
      <header className="flex h-16 items-center gap-3 border-b border-border bg-surface px-4 sm:px-8">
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
      <main className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-8 sm:py-10">{children}</main>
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

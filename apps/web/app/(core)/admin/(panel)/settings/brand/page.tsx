import { withTenant } from '@openeduro/db';
import { getPageTheme } from '@openeduro/pages';
import { installedThemes } from '@openeduro/theme-sdk/installed';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { getAuth } from '../../../../../../lib/auth';
import { getOrm } from '../../../../../../lib/db';
import { requirePlatform } from '../../../../../../lib/platform';
import { logoView } from '../../../onboarding/logo-view';
import { platformOrigin } from '../../courses/platform-host';
import { BrandSettingsForm } from './brand-settings-form';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.settings.brand');
  return { title: t('title') };
}

/**
 * Mockup `SettingsBrand` (PLAN 4): the platform's name, logo, colour, public theme (ADR 0040), the header of
 * its catalogue (ADR 0041) and default language, for
 * owners and admins. Its address is shown only: an own domain comes with the hosted edition.
 */
export default async function BrandSettingsPage() {
  const { tenantId, profile } = await requirePlatform();
  const requestHeaders = await headers();
  if (!(await getAuth().canManageOrganization(requestHeaders))) notFound();
  const organization = await getAuth().api.getFullOrganization({
    headers: requestHeaders,
    query: { organizationId: tenantId },
  });
  if (!organization) notFound();
  const t = await getTranslations('web.settings.brand');
  const { theme, logo } = await withTenant(await getOrm(), tenantId, async (em) => {
    const context = { em, tenantId };
    return {
      theme: await getPageTheme(context),
      logo: profile.logoFileId ? await logoView(context, profile.logoFileId) : null,
    };
  });
  return (
    <>
      <h2 className="sr-only">{t('title')}</h2>
      <BrandSettingsForm
        saved={{
          name: organization.name,
          color: profile.brandColor ?? '',
          theme,
          locale: profile.locale ?? '',
          headline: profile.catalogueHeadline ?? '',
          tagline: profile.catalogueTagline ?? '',
        }}
        logo={logo}
        photo={{ fileId: profile.cataloguePhotoFileId, mediaBase: `/media/${tenantId}` }}
        themes={installedThemes.map(({ id, name, colors }) => ({ id, name, colors }))}
        address={await platformOrigin(tenantId)}
      />
    </>
  );
}

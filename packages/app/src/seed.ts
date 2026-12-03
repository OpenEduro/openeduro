import type { MikroORM } from '@mikro-orm/postgresql';
import { seedDemo, type Auth } from '@openeduro/auth';
import { withTenant } from '@openeduro/db';
import { setOverride } from '@openeduro/i18n';
import {
  getProfile,
  isSetUp,
  saveAbout,
  saveBrand,
  saveLocaleSettings,
  type AboutInput,
  type BrandInput,
  type LocaleSettingsInput,
} from '@openeduro/organization';

/** Shows a tenant's own wording on the placeholder home page (ADR 0011). */
export const DEMO_OVERRIDE = {
  locale: 'pl',
  namespace: 'web',
  key: 'home.tagline',
  value: 'Akademia Anny: kursy, które zmieniają nawyki.',
};

/** Akademia Anny's answers in the onboarding wizard. */
export const DEMO_PROFILE = {
  about: { role: 'coach', offers: ['courses', 'consultations'], origin: 'new' },
  locale: { locale: 'pl', currency: 'PLN', timeZone: 'Europe/Warsaw' },
  // No invoice data, so the demo dashboard shows the "Dokończ konfigurację" list.
  brand: { brandColor: '#0F766E' },
} satisfies { about: AboutInput; locale: LocaleSettingsInput; brand: BrandInput };

/** `pnpm db:seed`: the demo tenant "Akademia Anny" (ADR 0009) and its demo data from the installed modules. */
export async function seedAll(auth: Auth, orm: MikroORM): Promise<{ created: boolean }> {
  const { organizationId, created } = await seedDemo(auth);
  await withTenant(orm, organizationId, async (em) => {
    const context = { em, tenantId: organizationId };
    await setOverride(context, DEMO_OVERRIDE);
    // A finished onboarding (ADR 0014), so the demo creator lands on the dashboard. Only when it is incomplete:
    // seeding again keeps a developer's own settings.
    const profile = await getProfile(context);
    if (!isSetUp(profile)) {
      await saveAbout(context, DEMO_PROFILE.about);
      await saveLocaleSettings(context, DEMO_PROFILE.locale);
    }
    if (!profile.brandColor) await saveBrand(context, DEMO_PROFILE.brand);
  });
  return { created };
}

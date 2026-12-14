import type { MikroORM } from '@mikro-orm/postgresql';
import { DEMO, seedDemo, type Auth } from '@openeduro/auth';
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

/**
 * Tomasz, a student of the demo platform (ADR 0028): verified, with a password, so he can sign in on the student
 * area at once. Only fills in what is missing: a developer's changes to him stay. The seed has no courses to enrol
 * him in; added to one in the panel, he sees it on the student area.
 */
export function seedDemoStudent(auth: Auth, organizationId: string): Promise<string> {
  return ensureStudentAccount(auth, organizationId, DEMO.student);
}

/**
 * A verified student of a platform who signs in with a password: `pnpm db:seed`'s Tomasz and `pnpm db:seed:qa`'s
 * students. Only fills in what is missing.
 */
export async function ensureStudentAccount(
  auth: Auth,
  organizationId: string,
  { name, email, password }: { name: string; email: string; password: string },
): Promise<string> {
  const ctx = await auth.$context;
  const { userId, created } = await auth.ensureStudent(organizationId, email);
  const user = await ctx.internalAdapter.findUserById(userId);
  if (created || !user?.emailVerified) {
    await ctx.internalAdapter.updateUser(userId, {
      ...(created ? { name } : {}),
      emailVerified: true,
    });
  }
  const accounts = await ctx.internalAdapter.findAccounts(userId);
  if (!accounts.some((account) => account.providerId === 'credential')) {
    await ctx.internalAdapter.linkAccount({
      userId,
      providerId: 'credential',
      accountId: userId,
      password: await ctx.password.hash(password),
    });
  }
  return userId;
}

/** `pnpm db:seed`: the demo tenant "Akademia Anny" (ADR 0009), its student and the installed modules' demo data. */
export async function seedAll(
  auth: Auth,
  orm: MikroORM,
): Promise<{ created: boolean; organizationId: string }> {
  const { organizationId, created } = await seedDemo(auth);
  await seedDemoStudent(auth, organizationId);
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
  return { created, organizationId };
}

'use server';

import { withTenant } from '@openeduro/db';
import {
  BRAND_SCHEMA,
  LOCALE_SETTINGS_SCHEMA,
  getProfile,
  saveBrand,
  saveCatalogueText,
  saveLocaleSettings,
} from '@openeduro/organization';
import { savePageTheme } from '@openeduro/pages';
import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { z } from 'zod';
import { getAuth } from '../../../../../../lib/auth';
import { getOrm } from '../../../../../../lib/db';
import {
  brandSettingsErrors,
  type BrandSettingsErrors,
} from '../../../../../../lib/onboarding-forms';
import { managedPlatform, platformProfile } from '../../../../../../lib/platform';

export type BrandSettingsNotice = 'nameNotSaved' | 'unexpected';
export type BrandSettingsResult =
  | { ok: true }
  | { ok: false; fields: BrandSettingsErrors }
  | { ok: false; notice: BrandSettingsNotice };

// Server actions are public endpoints: anything of another shape gets the generic failure.
const VALUES = z.object({
  name: z.string().max(500),
  color: z.string().max(50),
  theme: z.string().max(40),
  locale: z.string().max(10),
  headline: z.string().max(1000),
  tagline: z.string().max(1000),
});

/**
 * "Zapisz zmiany" (mockup SettingsBrand), for owners and admins. The colour, theme, catalogue texts and language are saved
 * together;
 * the name belongs to Better Auth, outside that transaction, so it goes last and its failure is told apart: saving
 * again is enough.
 */
export async function saveBrandSettingsAction(values: unknown): Promise<BrandSettingsResult> {
  const tenantId = await managedPlatform();
  const input = VALUES.safeParse(values);
  if (!tenantId || !input.success) return { ok: false, notice: 'unexpected' };
  const { name, color, theme, locale, headline, tagline } = input.data;
  const colorSaved = (await platformProfile(tenantId)).brandColor !== null;
  const fields = brandSettingsErrors(input.data, colorSaved);
  if (Object.keys(fields).length > 0) return { ok: false, fields };

  let step: BrandSettingsNotice = 'unexpected';
  try {
    await withTenant(await getOrm(), tenantId, async (em) => {
      const context = { em, tenantId };
      const { currency, timeZone } = await getProfile(context);
      if (color.trim() !== '') {
        await saveBrand(context, BRAND_SCHEMA.parse({ brandColor: color.trim() }));
      }
      await savePageTheme(context, { theme });
      await saveCatalogueText(context, { headline, tagline });
      // The currency and the time zone stay as they are.
      await saveLocaleSettings(
        context,
        LOCALE_SETTINGS_SCHEMA.parse({ locale, currency, timeZone }),
      );
    });
    step = 'nameNotSaved';
    await getAuth().api.updateOrganization({
      headers: await headers(),
      body: { organizationId: tenantId, data: { name: name.trim() } },
    });
  } catch (error) {
    // The kind only (CLAUDE.md invariant 11).
    console.error(
      'Saving the brand settings failed:',
      error instanceof Error ? error.name : 'unknown',
    );
    return { ok: false, notice: step };
  } finally {
    revalidatePath('/admin', 'layout');
  }
  return { ok: true };
}

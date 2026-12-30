'use server';

import { saveLegalSettings } from '@openeduro/app';
import { withTenant } from '@openeduro/db';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { getOrm } from '../../../../../../lib/db';
import { legalErrors, type LegalErrors } from '../../../../../../lib/legal-forms';
import { managedPlatform } from '../../../../../../lib/platform';

export type LegalSettingsResult = { ok: true } | { ok: false; fields?: LegalErrors };

// Server actions are public endpoints: anything of another shape gets the generic failure.
const VALUES = z.object({ terms: z.string().max(2000), privacy: z.string().max(2000) });

/** "Zapisz zmiany" on "Regulamin i zgody", for owners and admins; a page of the platform must be published. */
export async function saveLegalSettingsAction(values: unknown): Promise<LegalSettingsResult> {
  const tenantId = await managedPlatform();
  const input = VALUES.safeParse(values);
  if (!tenantId || !input.success) return { ok: false };
  const fields = legalErrors(input.data);
  if (Object.keys(fields).length > 0) return { ok: false, fields };
  try {
    const unpublished = await withTenant(await getOrm(), tenantId, (em) =>
      saveLegalSettings({ em, tenantId }, input.data),
    );
    if (unpublished.length > 0) {
      return {
        ok: false,
        fields: Object.fromEntries(unpublished.map((name) => [name, { key: 'unpublished' }])),
      };
    }
  } catch (error) {
    console.error(
      'Saving the legal links failed:',
      error instanceof Error ? error.name : 'unknown',
    );
    return { ok: false };
  }
  revalidatePath('/admin', 'layout');
  return { ok: true };
}

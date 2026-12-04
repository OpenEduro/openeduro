'use server';

import { withTenant } from '@openeduro/db';
import { getVideoSettings, saveVideoSettings } from '@openeduro/video';
import { VIDEO_PROVIDERS } from '@openeduro/video/rules';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { getOrm } from '../../../../../../lib/db';
import { getVideoDeps } from '../../../../../../lib/media';
import {
  videoSettingsErrors,
  videoSettingsFailure,
  videoSettingsPayload,
  type VideoSettingsFailure,
} from '../../../../../../lib/media-forms';
import { managedPlatform } from '../../../../../../lib/platform';

export type VideoSettingsResult = { ok: true } | { ok: false; failure: VideoSettingsFailure };

// What the form sends. Server actions are public endpoints: anything of another shape gets the generic failure; the
// values themselves are validated by the form's rules and again by the module.
const TEXT = z.string().max(1000);
const VALUES = z.object({
  provider: z.enum(VIDEO_PROVIDERS),
  libraryId: TEXT,
  cdnHost: TEXT,
  apiKey: TEXT,
  readOnlyKey: TEXT,
  tokenKey: TEXT,
});

const UNEXPECTED: VideoSettingsResult = {
  ok: false,
  failure: { kind: 'notice', notice: 'unexpected' },
};

/**
 * "Zapisz zmiany" (mockup SettingsVideo), for owners and admins: where new videos go and the platform's Bunny
 * library, checked with Bunny before it is saved. Keys left empty keep the saved ones.
 */
export async function saveVideoSettingsAction(values: unknown): Promise<VideoSettingsResult> {
  const tenantId = await managedPlatform();
  const input = VALUES.safeParse(values);
  if (!tenantId || !input.success) return UNEXPECTED;
  try {
    const result = await withTenant(
      await getOrm(),
      tenantId,
      async (em): Promise<VideoSettingsResult> => {
        const context = { em, tenantId };
        const keysSaved = (await getVideoSettings(context)).bunny !== null;
        const fields = videoSettingsErrors(input.data, keysSaved);
        if (Object.keys(fields).length > 0)
          return { ok: false, failure: { kind: 'fields', fields } };
        await saveVideoSettings(context, getVideoDeps(), videoSettingsPayload(input.data));
        return { ok: true };
      },
    );
    if (result.ok) revalidatePath('/admin/settings/video');
    return result;
  } catch (error) {
    const failure = videoSettingsFailure(error);
    if (failure.kind === 'notice' && failure.notice === 'unexpected') {
      // The kind only: the request held the creator's keys (invariant 11).
      console.error(
        'Saving the video settings failed:',
        error instanceof Error ? error.name : 'unknown',
      );
    }
    return { ok: false, failure };
  }
}

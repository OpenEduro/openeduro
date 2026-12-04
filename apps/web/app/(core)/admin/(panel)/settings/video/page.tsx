import { withTenant } from '@openeduro/db';
import { getVideoSettings, watchHours } from '@openeduro/video';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { getOrm } from '../../../../../../lib/db';
import { getVideoDeps } from '../../../../../../lib/media';
import {
  bunnyWebhookUrl,
  videoSettingsValues,
  watchPeriod,
} from '../../../../../../lib/media-forms';
import { requirePlatform } from '../../../../../../lib/platform';
import { VideoSettingsForm } from './video-settings-form';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.settings.video');
  return { title: t('title') };
}

/**
 * Mockup `SettingsVideo` (PLAN 2.2, ADR 0025): where new videos go, the platform's own Bunny library with the webhook
 * address to paste into Bunny, and this month's watch hours (Bunny's and, since PLAN 2.3b, the storage's). Saving is
 * for owners and admins.
 */
export default async function VideoSettingsPage() {
  const { tenantId } = await requirePlatform();
  const t = await getTranslations('web.settings.video');
  const period = watchPeriod(new Date());
  const { settings, hours } = await withTenant(await getOrm(), tenantId, async (em) => {
    const context = { em, tenantId };
    const saved = await getVideoSettings(context);
    // Bunny's statistics and the time played from storage (PLAN 2.3b); none of either leaves the line out, and so
    // does no answer from Bunny: the settings still open.
    const watched = await watchHours(context, getVideoDeps(), period).catch(() => null);
    return { settings: saved, hours: watched };
  });
  return (
    <>
      <h2 className="sr-only">{t('title')}</h2>
      <VideoSettingsForm
        saved={videoSettingsValues(settings)}
        keysSaved={settings.bunny !== null}
        webhookUrl={bunnyWebhookUrl(process.env.BETTER_AUTH_URL ?? '', tenantId)}
        watch={hours === null ? null : { hours, month: period.month }}
      />
    </>
  );
}

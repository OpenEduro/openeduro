import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { studentPlatform } from '../../../../../lib/student-platform';
import { firstParam, type SearchParams } from '../../../(auth)/auth-page';
import { PlatformFrame } from '../../../learn/platform-frame';
import { Unsubscribe } from './unsubscribe';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.learn.unsubscribe');
  return { title: t('title'), robots: { index: false } };
}

/**
 * Where the link in a marketing email leads (ADR 0054), without signing in and also on a platform that is closed. The
 * page itself changes nothing, as mail scanners open links; the browser then takes the person off, with no other click.
 */
export default async function UnsubscribePage({ searchParams }: { searchParams: SearchParams }) {
  const area = await studentPlatform();
  return (
    <PlatformFrame area={area}>
      <Unsubscribe noticeId={firstParam((await searchParams).notice) ?? ''} />
    </PlatformFrame>
  );
}

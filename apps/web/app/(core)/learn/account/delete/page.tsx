import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { learnerVisit } from '../../../../../lib/learning';
import { firstParam, type SearchParams } from '../../../(auth)/auth-page';
import { PlatformClosed, PlatformFrame, PlatformNoAccess } from '../../platform-frame';
import { ConfirmDeletion } from './confirm-deletion';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.learn.settings.delete');
  return { title: t('confirmTitle') };
}

/**
 * Where the emailed link leads (ADR 0041). Opening it deletes nothing, so a mail scanner cannot: the student, signed in
 * as the same person, confirms with the button.
 */
export default async function DeleteAccountPage({ searchParams }: { searchParams: SearchParams }) {
  const token = firstParam((await searchParams).token) ?? '';
  const visit = await learnerVisit(
    `/learn/account/delete?${new URLSearchParams({ token }).toString()}`,
  );
  if (visit.status === 'closed') return <PlatformClosed area={visit.area} />;
  if (visit.status === 'outsider')
    return <PlatformNoAccess area={visit.area} email={visit.email} />;
  const { area, user } = visit.learner;
  return (
    <PlatformFrame area={area}>
      <ConfirmDeletion token={token} email={user.email} platform={area.platform.name} />
    </PlatformFrame>
  );
}

import { getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';
import { getAuth } from '../../../../../lib/auth';
import { SettingsNav } from './settings-nav';

/** Mockup `DataPrivacy` frame: the settings title and the list of sections. Each page checks access itself. */
export default async function SettingsLayout({ children }: { children: ReactNode }) {
  const t = await getTranslations('web.settings');
  const canManage = await getAuth().canManageOrganization(await headers());
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        <p className="text-text-secondary">{t('subtitle')}</p>
      </div>
      <div className="grid gap-6 lg:grid-cols-[14rem_1fr]">
        <SettingsNav canManage={canManage} />
        <div className="flex min-w-0 flex-col gap-6">{children}</div>
      </div>
    </div>
  );
}

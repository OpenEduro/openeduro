import { Skeleton } from '@openeduro/ui';
import { getTranslations } from 'next-intl/server';

const SKELETON_ROWS = 5;

/** Mockup Coupons, state "loading": the list's rows while the server reads the coupons. */
export default async function CouponsLoading() {
  const t = await getTranslations('web.coupons');
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold">{t('title')}</h1>
      <div
        aria-busy="true"
        role="status"
        aria-label={t('list.loading')}
        className="divide-y divide-border rounded-lg border border-border bg-surface"
      >
        {Array.from({ length: SKELETON_ROWS }, (_, row) => (
          <div key={row} className="p-4">
            <Skeleton className="h-5 w-2/3" />
          </div>
        ))}
      </div>
    </div>
  );
}

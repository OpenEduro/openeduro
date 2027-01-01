import { getTranslations } from 'next-intl/server';

/** The title of the verification's two pages. */
export async function VerifyHeading({ platform }: { platform: string }) {
  const t = await getTranslations('web.verify');
  return (
    <div className="flex flex-col gap-2">
      <h1 className="text-3xl font-semibold text-balance">{t('title')}</h1>
      <p className="text-text-secondary">{t('intro', { platform })}</p>
    </div>
  );
}

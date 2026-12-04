import { getTranslations } from 'next-intl/server';

/** An address of the platform with no published page: a short message and the way back to its home page. */
export default async function SiteNotFound() {
  const t = await getTranslations('web.site');
  return (
    <main className="oe-page" style={{ padding: '48px 24px' }}>
      <h1 className="oe-heading">{t('notFound')}</h1>
      <p className="oe-text">{t('notFoundHint')}</p>
      <p className="oe-text">
        <a href="/">{t('home')}</a>
      </p>
    </main>
  );
}

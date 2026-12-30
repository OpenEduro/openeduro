import { getTranslations } from 'next-intl/server';
import { currentSite } from '../../../lib/site';
import { STORE_PATH } from '../../../lib/store-seo';

export { notFoundMetadata as generateMetadata } from '../../../lib/not-found-metadata';

/** Mockup NotFound on an address of the platform with no published page (ADR 0041), without the app's styles. */
export default async function SiteNotFound() {
  const t = await getTranslations('web.store');
  const site = await currentSite();
  return (
    <div className="site-not-found">
      {site ? (
        <header>
          <a href={STORE_PATH}>{site.name}</a>
        </header>
      ) : null}
      <main>
        <p aria-hidden="true">404</p>
        <h1>{t('notFound.title')}</h1>
        <p>{t('notFound.description')}</p>
        {site ? (
          <nav aria-label={t('nav.label')}>
            <a href={STORE_PATH}>{t('notFound.store')}</a>
            <a href="/learn">{t('notFound.signIn')}</a>
          </nav>
        ) : null}
      </main>
    </div>
  );
}

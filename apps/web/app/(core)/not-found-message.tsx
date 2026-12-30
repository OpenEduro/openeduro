import { Button, Link } from '@openeduro/ui';
import { getTranslations } from 'next-intl/server';
import { STORE_PATH } from '../../lib/store-seo';

/** Mockup NotFound: what happened, and the ways on. Without a platform on the address there is nowhere to go. */
export async function NotFoundMessage({ links }: { links: boolean }) {
  const t = await getTranslations('web.store.notFound');
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 px-4 py-16 text-center">
      <p className="text-5xl font-bold text-primary" aria-hidden="true">
        404
      </p>
      <h1 className="text-2xl font-semibold">{t('title')}</h1>
      <p className="text-text-secondary">{t('description')}</p>
      {links ? (
        <div className="mt-2 flex flex-wrap justify-center gap-3">
          <Button asChild>
            <Link href={STORE_PATH}>{t('store')}</Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/learn">{t('signIn')}</Link>
          </Button>
        </div>
      ) : null}
    </div>
  );
}

import { Button, Link } from '@openeduro/ui';
import { getTranslations } from 'next-intl/server';

/** The creator panel's 404 page; it renders inside the shell, so the menu stays available. */
export default async function AdminNotFound() {
  const t = await getTranslations('web.notFound');
  return (
    <div className="flex flex-col items-start gap-3">
      <h1 className="text-2xl font-semibold">{t('title')}</h1>
      <p className="text-text-secondary">{t('description')}</p>
      <Button asChild variant="outline">
        <Link href="/admin">{t('back')}</Link>
      </Button>
    </div>
  );
}

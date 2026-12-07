import { Breadcrumbs } from '@openeduro/ui';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { requirePlatform } from '../../../../../../lib/platform';
import { newProductKind } from '../../../../../../lib/product-forms';
import { NewProductForm } from './new-product-form';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.products.editor.new');
  return { title: t('title') };
}

/**
 * A new product (PLAN 3): its kind (from the list's "+ Nowy", `?kind=file|bundle`), name and address. It starts as a
 * draft and opens in mockup `ProductEditor`.
 */
export default async function NewProductPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requirePlatform();
  const t = await getTranslations('web.products.editor');
  const kind = newProductKind((await searchParams).kind);
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Breadcrumbs
          label={t('breadcrumbs')}
          backLabel={t('backToList')}
          items={[{ label: t('products'), href: '/admin/products' }, { label: t('new.title') }]}
        />
        <h1 className="text-2xl font-semibold">{t('new.title')}</h1>
      </div>
      <NewProductForm key={kind} kind={kind} />
    </div>
  );
}

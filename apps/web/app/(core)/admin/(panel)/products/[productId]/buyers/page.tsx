import { Breadcrumbs } from '@openeduro/ui';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { platformTimeZone } from '../../../../../../../lib/platform';
import { PRODUCTS_PATH } from '../../../../../../../lib/product-list';
import { loadProduct } from '../product';
import { BuyersScreen } from './buyers-screen';
import { loadBuyers } from './load';

type Params = Promise<{ productId: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { product } = await loadProduct((await params).productId);
  const t = await getTranslations('web.buyers');
  return { title: `${t('title')} · ${product.title}` };
}

/**
 * Mockup `ProductBuyers` (ADR 0035): everyone who has or had the product, with how they got it and what they paid;
 * access given by hand, taken back, the email sent again, and the CSV export.
 */
export default async function ProductBuyersPage({ params }: { params: Params }) {
  const { tenantId, profile, product } = await loadProduct((await params).productId);
  const t = await getTranslations('web.buyers');
  const tEditor = await getTranslations('web.products.editor');
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Breadcrumbs
          label={tEditor('breadcrumbs')}
          backLabel={t('back', { title: product.title })}
          items={[
            { label: tEditor('products'), href: PRODUCTS_PATH },
            { label: product.title, href: `${PRODUCTS_PATH}/${product.id}` },
            { label: t('title') },
          ]}
        />
        <h1 className="text-2xl font-semibold text-pretty">
          {t('heading', { title: product.title })}
        </h1>
      </div>
      <BuyersScreen
        productId={product.id}
        buyers={await loadBuyers(tenantId, product.id)}
        timeZone={platformTimeZone(profile)}
      />
    </div>
  );
}

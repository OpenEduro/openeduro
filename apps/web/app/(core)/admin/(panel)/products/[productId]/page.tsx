import { Badge, Breadcrumbs } from '@openeduro/ui';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { platformTimeZone } from '../../../../../../lib/platform';
import { productValues } from '../../../../../../lib/product-forms';
import { loadOffers } from '../../offers/load';
import { OffersEditor } from '../../offers/offers-editor';
import { loadProduct, loadProductContent } from './product';
import { ProductEditor } from './product-editor';

type Params = Promise<{ productId: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { product } = await loadProduct((await params).productId);
  return { title: product.title };
}

const STATUS_BADGE = { draft: 'neutral', active: 'success', retired: 'warning' } as const;

/**
 * Mockup `ProductEditor` (PLAN 3): breadcrumbs "Produkty › <nazwa>", the title with the kind and the status, and the
 * editor's four tabs saved from the sticky bar. Subscriptions and consultation packages come later.
 */
export default async function ProductEditorPage({ params }: { params: Params }) {
  const { tenantId, profile, product } = await loadProduct((await params).productId);
  const t = await getTranslations('web.products.editor');
  const { files, candidates } = await loadProductContent(tenantId, product);
  const offers = await loadOffers(tenantId, { kind: 'product', id: product.id });
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Breadcrumbs
          label={t('breadcrumbs')}
          backLabel={t('backToList')}
          items={[{ label: t('products'), href: '/admin/products' }, { label: product.title }]}
        />
        <h1 className="text-2xl font-semibold text-pretty">{product.title}</h1>
        <p className="flex flex-wrap items-center gap-2 text-text-secondary">
          <span>{t(`kinds.${product.kind}.title`)}</span>
          <span aria-hidden="true">·</span>
          <Badge variant={STATUS_BADGE[product.status]}>{t(`statuses.${product.status}`)}</Badge>
        </p>
      </div>
      <ProductEditor
        key={product.id}
        productId={product.id}
        kind={product.kind}
        initial={productValues(product, platformTimeZone(profile), profile.currency ?? undefined)}
        files={files}
        candidates={candidates}
      />
      <OffersEditor data={offers} />
    </div>
  );
}

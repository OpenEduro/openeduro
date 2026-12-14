import { Badge, Breadcrumbs } from '@openeduro/ui';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { platformTimeZone } from '../../../../../../lib/platform';
import { productValues } from '../../../../../../lib/product-forms';
import { loadOffers } from '../../offers/load';
import { OffersEditor } from '../../offers/offers-editor';
import { platformOrigin } from '../../courses/platform-host';
import { loadProduct, loadProductContent, loadProductStats } from './product';
import { ProductEditor } from './product-editor';

type Params = Promise<{ productId: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { product } = await loadProduct((await params).productId);
  return { title: product.title };
}

const STATUS_BADGE = { draft: 'neutral', active: 'success', retired: 'warning' } as const;

/**
 * Mockup `ProductEditor` as a workspace (PLAN 3, ADR 0035): breadcrumbs "Produkty › <nazwa>", the title with the kind
 * and the status, the editor's four sections with its sidebar, and the offers. Subscriptions and consultation
 * packages come later.
 */
export default async function ProductEditorPage({ params }: { params: Params }) {
  const { tenantId, profile, product } = await loadProduct((await params).productId);
  const t = await getTranslations('web.products.editor');
  const { files, candidates } = await loadProductContent(tenantId, product);
  const offers = await loadOffers(tenantId, { kind: 'product', id: product.id });
  const stats = await loadProductStats(tenantId, product.id);
  const timeZone = platformTimeZone(profile);
  return (
    <div className="flex max-w-6xl flex-col gap-6">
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
          {product.archivedAt ? <Badge variant="neutral">{t('archived')}</Badge> : null}
        </p>
      </div>
      <ProductEditor
        key={product.id}
        productId={product.id}
        kind={product.kind}
        initial={productValues(product, timeZone, profile.currency ?? undefined)}
        files={files}
        candidates={candidates}
        product={{
          id: product.id,
          title: product.title,
          slug: product.slug,
          kind: product.kind,
          archived: product.archivedAt !== null,
        }}
        coverFileId={product.coverFileId}
        mediaBase={`/media/${tenantId}`}
        origin={await platformOrigin(tenantId)}
        now={new Date().toISOString()}
        stats={stats}
        timeZone={timeZone}
      />
      <div className="max-w-3xl">
        <OffersEditor data={offers} />
      </div>
    </div>
  );
}

import { withTenant } from '@openeduro/db';
import { studentProducts } from '@openeduro/products';
import { getTranslations } from 'next-intl/server';
import { getOrm } from '../../../lib/db';

/**
 * "Twoje produkty" on the student's home (PLAN 3 products): the file products they may download, bought, claimed or
 * given, alone or in a bundle; each file downloads through a short-lived link. Nothing shows without products.
 */
export async function MyProducts({ tenantId, userId }: { tenantId: string; userId: string }) {
  const products = await withTenant(await getOrm(), tenantId, (em) =>
    studentProducts({ em, tenantId }, userId),
  );
  if (products.length === 0) return null;
  const t = await getTranslations('web.learn.products');
  return (
    <section aria-labelledby="my-products" className="flex flex-col gap-4">
      <h2 id="my-products" className="text-lg font-medium">
        {t('title')}
      </h2>
      <ul className="grid gap-4 sm:grid-cols-2">
        {products.map((product) => (
          <li
            key={product.productId}
            className="flex flex-col gap-2 rounded-xl border border-border bg-surface p-4"
          >
            <h3 className="font-medium">{product.title}</h3>
            <ul className="flex flex-col gap-1 text-sm">
              {product.files.map((file) => (
                <li key={file.fileId}>
                  <a
                    href={`/learn/products/${product.productId}/files/${file.fileId}`}
                    className="underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                    aria-label={t('download', { file: file.name })}
                  >
                    {file.name}
                  </a>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  );
}

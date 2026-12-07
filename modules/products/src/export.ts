import type { TenantContext } from '@openeduro/platform';
import { Product, ProductAccess } from './entity';
import { getProduct, type ProductDetail } from './products';

/** A product in the platform's data export (ADR 0015): its fields, files, bundle items and who has access. */
export interface ExportedProduct extends ProductDetail {
  access: { userId: string; source: string; grantedAt: Date; accessUntil: Date | null }[];
}

/** Every product of the platform, by title, for the data export; user ids only (the export adds the people). */
export async function exportProducts(context: TenantContext): Promise<ExportedProduct[]> {
  const { em } = context;
  const rows = await em.find(Product, {}, { orderBy: { searchKey: 'asc', id: 'asc' } });
  const exported: ExportedProduct[] = [];
  // One read after another: they share the transaction's connection.
  for (const row of rows) {
    const detail = await getProduct(context, row.id);
    if (!detail) continue;
    const access = await em.find(
      ProductAccess,
      { product: row.id },
      { orderBy: { grantedAt: 'asc', id: 'asc' } },
    );
    exported.push({
      ...detail,
      access: access.map(({ userId, source, grantedAt, accessUntil }) => ({
        userId,
        source,
        grantedAt,
        accessUntil: accessUntil ?? null,
      })),
    });
  }
  return exported;
}

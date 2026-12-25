import { productBuyerRows } from '@openeduro/app';
import { getAuth } from '../../../../../../../lib/auth';
import { getOrm } from '../../../../../../../lib/db';
import type { BuyerView } from '../../../../../../../lib/product-buyers';

/** Everyone who has or had the product, as the screen and the export show them. */
export async function loadBuyers(tenantId: string, productId: string): Promise<BuyerView[]> {
  const rows = await productBuyerRows(
    { auth: getAuth(), orm: await getOrm() },
    tenantId,
    productId,
  );
  return rows.map((row) => ({
    accessId: row.accessId,
    userId: row.userId,
    name: row.name,
    email: row.email,
    source: row.source,
    grantedAt: row.grantedAt.toISOString(),
    accessUntil: row.accessUntil?.toISOString() ?? null,
    payment: row.payment
      ? {
          amount: row.payment.amount,
          currency: row.payment.currency,
          orderId: row.payment.orderId,
          givesAccess: row.payment.givesAccess,
        }
      : null,
  }));
}

import { withTenant } from '@openeduro/db';
import { listOrders, ORDERS_READ_MAX } from '@openeduro/payments';
import { getTranslations } from 'next-intl/server';
import { getOrm } from '../../../../../../lib/db';
import {
  ORDERS_CSV_COLUMNS,
  methodKey,
  orderListParams,
  ordersCsv,
} from '../../../../../../lib/order-forms';
import { managedPlatform, platformProfile, platformTimeZone } from '../../../../../../lib/platform';

/** "Eksport CSV" of mockup Orders: the orders of the tab and the search shown, every page, for owners and admins. */
export async function GET(request: Request): Promise<Response> {
  const tenantId = await managedPlatform();
  if (!tenantId) return new Response(null, { status: 403 });
  const url = new URL(request.url);
  const state = orderListParams(Object.fromEntries(url.searchParams));
  const { orders } = await withTenant(await getOrm(), tenantId, (em) =>
    listOrders(
      { em, tenantId },
      { tab: state.tab, query: state.query, page: 1, pageSize: ORDERS_READ_MAX },
    ),
  );
  const t = await getTranslations('web.orders');
  const csv = ordersCsv(
    orders,
    {
      header: ORDERS_CSV_COLUMNS.map((column) => t(`csv.${column}`)),
      status: (status) => t(`status.${status}`),
      method: (method) => {
        const key = methodKey(method);
        return key === 'other' ? method : t(`methods.${key}`);
      },
    },
    platformTimeZone(await platformProfile(tenantId)),
  );
  return new Response(csv, {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': 'attachment; filename="zamowienia.csv"',
      'cache-control': 'no-store',
    },
  });
}

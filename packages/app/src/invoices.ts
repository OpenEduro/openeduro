import { queueOrderCorrection, queueOrderInvoice } from '@openeduro/invoicing';
import { DEFAULT_TIME_ZONE, getProfile, getSeller } from '@openeduro/organization';
import { getOrder, orderPaid, orderRefunded } from '@openeduro/payments';
import {
  defineModule,
  on,
  type EventBus,
  type ModuleDefinition,
  type TenantContext,
} from '@openeduro/platform';

/** The platform's time zone: invoices are dated by it (ADR 0033). */
export async function platformTimeZone(context: TenantContext): Promise<string> {
  return (await getProfile(context)).timeZone ?? DEFAULT_TIME_ZONE;
}

/**
 * Invoices follow orders (PLAN 3 invoicing, ADR 0033): a paid order queues its invoice (or bill) at the platform's
 * invoicing service, and each refund, whole or in part, a correction. Composed here from payments' `getOrder`, the
 * organization's seller and time zone, and invoicing's own data, so none of these modules reads another's tables.
 * The jobs read the order again each time and invoicing keeps one document per order and step, so a repeated job
 * changes nothing.
 */
export function invoiceIssuingModule({
  events,
}: {
  events: () => Promise<EventBus>;
}): ModuleDefinition {
  return defineModule({
    id: 'invoice-issuing',
    version: '1.0.0',
    dependsOn: ['organization', 'payments', 'invoicing'],
    listens: [
      on(orderPaid, 'job', async ({ orderId }, context) => {
        // An order the platform no longer has (its deletion runs): nothing to invoice.
        const order = await getOrder(context, orderId);
        if (!order) return;
        await queueOrderInvoice(context, await events(), {
          order,
          seller: await getSeller(context),
          timeZone: await platformTimeZone(context),
        });
      }),
      on(orderRefunded, 'job', async ({ orderId }, context) => {
        const order = await getOrder(context, orderId);
        if (!order) return;
        await queueOrderCorrection(context, await events(), {
          order,
          timeZone: await platformTimeZone(context),
        });
      }),
    ],
  });
}

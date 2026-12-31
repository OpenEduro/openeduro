import { deletionScheduled } from '@openeduro/organization';
import { defineModule, on, type EventBus, type ModuleDefinition } from '@openeduro/platform';
import type { PaymentDeps } from './accounts';
import {
  PaymentAccount,
  PaymentCharge,
  PaymentEvent,
  PaymentOrder,
  PaymentOrderItem,
  PaymentRefund,
} from './entity';
import {
  accessChanged,
  installmentOverdue,
  orderCanceled,
  orderPaid,
  orderRefunded,
  stripeEventReceived,
} from './events';
import { cancelPlatformSubscriptions, limitOrderInstallments } from './orders';
import { Migration20261204152425PaymentInit } from './migrations/Migration20261204152425PaymentInit';
import { Migration20261207093430OrderItemPosition } from './migrations/Migration20261207093430OrderItemPosition';
import { Migration20261214132917OrderDiscount } from './migrations/Migration20261214132917OrderDiscount';
import { Migration20261222101425OrdersRefunds } from './migrations/Migration20261222101425OrdersRefunds';
import { Migration20261225152849OrderBuyerIndex } from './migrations/Migration20261225152849OrderBuyerIndex';
import { Migration20261230130853OverdueInstallments } from './migrations/Migration20261230130853OverdueInstallments';
import { Migration20261231072342Disputes } from './migrations/Migration20261231072342Disputes';
import { Migration20261230221826RefundParts } from './migrations/Migration20261230221826RefundParts';
import { handleStripeEvent } from './stripe-events';

/**
 * Payments (PLAN 3, ADR 0030): the platform's Stripe account, orders paid at once or in installments, refunds.
 * Money goes to the creator's own Stripe account with no fee (invariant 9). `deps` and `events` are created on first
 * use, so processes that only read the module list need neither.
 */
export function paymentsModule({
  deps,
  events,
}: {
  deps: () => PaymentDeps;
  /** The event bus, for the background handling of Stripe events (it emits the order's events). */
  events: () => Promise<EventBus>;
}): ModuleDefinition {
  return defineModule({
    id: 'payments',
    version: '1.0.0',
    dependsOn: ['organization'],
    // Parents first: a platform's deletion removes children first.
    entities: [
      PaymentAccount,
      PaymentOrder,
      PaymentOrderItem,
      PaymentCharge,
      PaymentEvent,
      PaymentRefund,
    ],
    migrations: [
      { name: 'Migration20261204152425PaymentInit', class: Migration20261204152425PaymentInit },
      {
        name: 'Migration20261207093430OrderItemPosition',
        class: Migration20261207093430OrderItemPosition,
      },
      { name: 'Migration20261214132917OrderDiscount', class: Migration20261214132917OrderDiscount },
      { name: 'Migration20261222101425OrdersRefunds', class: Migration20261222101425OrdersRefunds },
      {
        name: 'Migration20261225152849OrderBuyerIndex',
        class: Migration20261225152849OrderBuyerIndex,
      },
      {
        name: 'Migration20261230130853OverdueInstallments',
        class: Migration20261230130853OverdueInstallments,
      },
      { name: 'Migration20261230221826RefundParts', class: Migration20261230221826RefundParts },
      { name: 'Migration20261231072342Disputes', class: Migration20261231072342Disputes },
    ],
    emits: [
      orderPaid,
      orderRefunded,
      orderCanceled,
      installmentOverdue,
      accessChanged,
      stripeEventReceived,
    ],
    listens: [
      on(stripeEventReceived, 'job', async ({ eventId }, context) =>
        handleStripeEvent(context, deps(), await events(), eventId),
      ),
      // A paid installment plan ends after its last installment (ADR 0030).
      on(orderPaid, 'job', ({ orderId }, context) =>
        limitOrderInstallments(context, deps(), orderId),
      ),
      // ADR 0015, 0017: a platform waiting for its deletion charges its students no more.
      on(deletionScheduled, 'job', (_payload, context) =>
        cancelPlatformSubscriptions(context, deps()),
      ),
    ],
  });
}

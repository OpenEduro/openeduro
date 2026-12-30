import { randomBytes, randomUUID } from 'node:crypto';
import { withTenant } from '@openeduro/db';
import { createSecretBox, type EventBus, type TenantContext } from '@openeduro/platform';
import { createTestDatabase, type TestDatabase } from '@openeduro/testing';
import { afterAll, beforeAll, beforeEach } from 'vitest';
import {
  PaymentAccount,
  PaymentCharge,
  PaymentEvent,
  PaymentOrder,
  PaymentOrderItem,
  PaymentRefund,
  connectStripe,
  handleStripeEvent,
  receiveStripeEvent,
  refreshPaymentAccount,
  startCheckout,
  type PaymentDeps,
  type SaleItem,
} from '../src/index';
import { fakeStripe, type FakeStripe } from '../src/testing';

export const BUYER = { userId: 'user-marta', email: 'marta@example.com', name: 'Marta Nowak' };
const RETURN = 'https://anna.test/checkout/done';

export const saleItem = (fields: Partial<SaleItem> = {}): SaleItem => ({
  kind: 'course',
  refId: randomUUID(),
  title: 'Pewność siebie',
  amount: 49_700,
  currency: 'PLN',
  installments: null,
  ...fields,
});

type RecordingBus = EventBus & { emitted: { name: string; payload: unknown; startAfter?: Date }[] };

/**
 * A test database with the payments module and a fake Stripe, fresh for each test, with the steps most tests take: a
 * platform that sells, a checkout, Stripe's events as the webhook and the job handle them.
 */
export function paymentsHarness() {
  let db: TestDatabase;
  let stripe: FakeStripe;
  let deps: PaymentDeps;
  let bus: RecordingBus;
  const box = createSecretBox(randomBytes(32));

  beforeAll(async () => {
    db = await createTestDatabase({
      entities: [
        PaymentAccount,
        PaymentOrder,
        PaymentOrderItem,
        PaymentCharge,
        PaymentEvent,
        PaymentRefund,
      ],
    });
  });

  beforeEach(() => {
    stripe = fakeStripe();
    deps = { gateway: stripe, box, connect: true };
    const emitted: RecordingBus['emitted'] = [];
    bus = {
      emitted,
      emit: (_context, event, payload, options) => {
        emitted.push({ name: event.name, payload, ...options });
        return Promise.resolve();
      },
      close: () => Promise.resolve(),
    };
  });

  afterAll(async () => {
    await db?.drop();
  });

  const inTenant = <T>(tenantId: string, work: (ctx: TenantContext) => Promise<T>) =>
    withTenant(db.orm, tenantId, (em) => work({ em, tenantId }));

  /** A platform whose Stripe account takes payments. */
  async function sellingPlatform(): Promise<string> {
    const tenant = randomUUID();
    await inTenant(tenant, (ctx) =>
      connectStripe(ctx, deps, { email: null, returnUrl: RETURN, refreshUrl: RETURN }),
    );
    const account = [...stripe.accounts.keys()].at(-1) ?? '';
    stripe.setAccount(account);
    await inTenant(tenant, (ctx) => refreshPaymentAccount(ctx, deps));
    return tenant;
  }

  const checkout = (
    tenant: string,
    { items = [saleItem()], installments = 1, buyer = BUYER } = {},
  ) =>
    inTenant(tenant, (ctx) =>
      startCheckout(ctx, deps, { items, buyer, installments, returnUrl: RETURN }),
    );

  /** Stripe delivers an event: it is received, then handled in the background. */
  async function deliver(tenant: string, type: string, objectId: string) {
    const event = stripe.event(type, objectId);
    const received = await inTenant(tenant, (ctx) =>
      receiveStripeEvent(ctx, bus, { stripeEventId: event.id, type }),
    );
    if (received) await inTenant(tenant, (ctx) => handleStripeEvent(ctx, deps, bus, received));
  }

  /** A checkout paid and confirmed by Stripe's event. */
  async function paidOrder(
    tenant: string,
    options: Parameters<typeof checkout>[1] & { method?: string } = {},
  ) {
    const started = await checkout(tenant, options);
    const paid = stripe.pay(started.checkoutSessionId, options.method);
    await deliver(tenant, 'checkout.session.completed', started.checkoutSessionId);
    return { ...started, paid };
  }

  /** Stripe's charge of a payment, as `charge.refunded` names it. */
  const chargeOf = (paymentIntentId: string | null) =>
    [...stripe.charges.values()].find((item) => item.paymentIntentId === paymentIntentId)?.id ?? '';

  return {
    get db() {
      return db;
    },
    get stripe() {
      return stripe;
    },
    get deps() {
      return deps;
    },
    get bus() {
      return bus;
    },
    inTenant,
    sellingPlatform,
    checkout,
    deliver,
    paidOrder,
    chargeOf,
  };
}

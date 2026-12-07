import { randomBytes, randomUUID } from 'node:crypto';
import { withTenant } from '@openeduro/db';
import { createSecretBox, type EventBus, type TenantContext } from '@openeduro/platform';
import { createTestDatabase, type TestDatabase } from '@openeduro/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  PaymentAccount,
  PaymentCharge,
  PaymentEvent,
  PaymentOrder,
  PaymentOrderItem,
  connectStripe,
  receiveConnectWebhook,
  receiveKeysWebhook,
  receiveStripeEvent,
  saveStripeKeys,
  signStripePayload,
  stripeEventReceived,
  type PaymentDeps,
} from '../src/index';
import { fakeStripe, type FakeStripe } from '../src/testing';

let db: TestDatabase;
let stripe: FakeStripe;
let deps: PaymentDeps;
let bus: EventBus & { emitted: { name: string; payload: unknown }[] };
const box = createSecretBox(randomBytes(32));

const PLATFORM_SECRET = 'whsec_installation';
const KEYS = {
  secretKey: 'sk_test_51AnnaSecret',
  publishableKey: 'pk_test_51AnnaPublic',
  webhookSecret: 'whsec_annaWebhook',
};
const NOW = 1_800_000_000;
const URLS = { returnUrl: 'https://app.test/back', refreshUrl: 'https://app.test/again' };

beforeAll(async () => {
  db = await createTestDatabase({
    entities: [PaymentAccount, PaymentOrder, PaymentOrderItem, PaymentCharge, PaymentEvent],
  });
});

beforeEach(() => {
  stripe = fakeStripe();
  deps = { gateway: stripe, box, connect: true };
  const emitted: { name: string; payload: unknown }[] = [];
  bus = {
    emitted,
    emit: (_context, event, payload) => {
      emitted.push({ name: event.name, payload });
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

/** A delivery as Stripe sends it: the raw body and its `Stripe-Signature` header. */
function delivery(event: Record<string, unknown>, secret: string, at = NOW) {
  const body = JSON.stringify({ object: 'event', livemode: false, ...event });
  return { body, signature: signStripePayload(body, secret, at) };
}

/** A platform linked through the installation's Connect platform, and its account. */
async function connectedPlatform() {
  const tenant = randomUUID();
  await inTenant(tenant, (ctx) => connectStripe(ctx, deps, { email: null, ...URLS }));
  const [account = ''] = [...stripe.accounts.keys()];
  return { tenant, account };
}

const receivedIn = (tenant: string) =>
  inTenant(tenant, (ctx) => ctx.em.find(PaymentEvent, {}, { orderBy: { createdAt: 'asc' } }));

describe('Stripe webhooks (PLAN 3, ADR 0030, invariant 11)', () => {
  it('receives a connected account’s event for its platform, once', async () => {
    const { tenant, account } = await connectedPlatform();
    const sent = delivery({ id: 'evt_1', type: 'account.updated', account }, PLATFORM_SECRET);
    const receive = () =>
      receiveConnectWebhook(db.orm, deps, bus, { ...sent, secret: PLATFORM_SECRET }, NOW);

    expect(await receive()).toBe('received');
    expect(await receive()).toBe('received');

    const rows = await receivedIn(tenant);
    expect(rows.map(({ stripeEventId, type }) => ({ stripeEventId, type }))).toEqual([
      { stripeEventId: 'evt_1', type: 'account.updated' },
    ]);
    expect(bus.emitted).toEqual([
      { name: stripeEventReceived.name, payload: { eventId: rows[0]?.id } },
    ]);
  });

  it('refuses a delivery that Stripe did not sign, or signed long ago', async () => {
    const { tenant, account } = await connectedPlatform();
    const event = { id: 'evt_2', type: 'account.updated', account };
    const forged = delivery(event, 'whsec_someone_else');
    const old = delivery(event, PLATFORM_SECRET, NOW - 600);

    for (const sent of [forged, old, { body: forged.body, signature: null }]) {
      expect(
        await receiveConnectWebhook(db.orm, deps, bus, { ...sent, secret: PLATFORM_SECRET }, NOW),
      ).toBe('invalid-signature');
    }
    expect(await receivedIn(tenant)).toEqual([]);
    expect(bus.emitted).toEqual([]);
  });

  it('ignores signed events that are no platform’s: the installation’s own, unknown accounts, odd bodies', async () => {
    const { tenant } = await connectedPlatform();
    const otherPlatform = randomUUID();
    const stranger = (await stripe.createAccount({ tenantId: otherPlatform, email: null })).id;
    const ignored = [
      delivery({ id: 'evt_3', type: 'account.updated' }, PLATFORM_SECRET),
      delivery({ id: 'evt_4', type: 'account.updated', account: 'acct_unknown' }, PLATFORM_SECRET),
      // An account naming a platform in its metadata that never linked it.
      delivery({ id: 'evt_5', type: 'account.updated', account: stranger }, PLATFORM_SECRET),
      delivery({ type: 'account.updated' }, PLATFORM_SECRET),
      { body: 'not json', signature: signStripePayload('not json', PLATFORM_SECRET, NOW) },
    ];

    for (const sent of ignored) {
      expect(
        await receiveConnectWebhook(db.orm, deps, bus, { ...sent, secret: PLATFORM_SECRET }, NOW),
      ).toBe('ignored');
    }
    expect(await receivedIn(tenant)).toEqual([]);
    expect(await receivedIn(otherPlatform)).toEqual([]);
  });

  it('receives a platform’s own-keys events checked with its own webhook secret', async () => {
    const tenant = randomUUID();
    stripe.setAccount('acct_own');
    stripe.keys.set(KEYS.secretKey, 'acct_own');
    await inTenant(tenant, (ctx) => saveStripeKeys(ctx, { ...deps, connect: false }, KEYS));
    const event = { id: 'evt_6', type: 'charge.refunded' };
    const receive = (sent: { body: string; signature: string | null }) =>
      inTenant(tenant, (ctx) => receiveKeysWebhook(ctx, deps, bus, sent, NOW));

    expect(await receive(delivery(event, PLATFORM_SECRET))).toBe('invalid-signature');
    expect(await receive(delivery(event, KEYS.webhookSecret))).toBe('received');
    expect((await receivedIn(tenant)).map(({ stripeEventId }) => stripeEventId)).toEqual(['evt_6']);
  });

  it('hands an event Stripe delivers again to a new job when the earlier one never finished', async () => {
    const tenant = randomUUID();
    const receive = () =>
      inTenant(tenant, (ctx) =>
        receiveStripeEvent(ctx, bus, { stripeEventId: 'evt_stuck', type: 'invoice.paid' }),
      );
    const first = await receive();
    // Delivered again at once: the first job may still be running.
    expect(await receive()).toBeNull();
    // Still not handled a minute later: its job gave up (e.g. Stripe was down through its retries).
    await inTenant(tenant, ({ em }) =>
      em.nativeUpdate(
        PaymentEvent,
        { id: first ?? '' },
        { createdAt: new Date(Date.now() - 120_000) },
      ),
    );
    expect(await receive()).toBe(first);
    expect(bus.emitted.filter(({ name }) => name === stripeEventReceived.name)).toHaveLength(2);
    // Handled: never again.
    await inTenant(tenant, ({ em }) =>
      em.nativeUpdate(PaymentEvent, { id: first ?? '' }, { processedAt: new Date() }),
    );
    expect(await receive()).toBeNull();
  });

  it('answers a platform without its own keys like a wrong signature', async () => {
    const { tenant } = await connectedPlatform();
    const sent = delivery({ id: 'evt_7', type: 'charge.refunded' }, PLATFORM_SECRET);

    expect(await inTenant(tenant, (ctx) => receiveKeysWebhook(ctx, deps, bus, sent, NOW))).toBe(
      'invalid-signature',
    );
    expect(
      await inTenant(randomUUID(), (ctx) => receiveKeysWebhook(ctx, deps, bus, sent, NOW)),
    ).toBe('invalid-signature');
  });
});

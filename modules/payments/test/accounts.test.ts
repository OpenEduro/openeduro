import { randomBytes, randomUUID } from 'node:crypto';
import { withTenant } from '@openeduro/db';
import { createSecretBox, type TenantContext } from '@openeduro/platform';
import { createTestDatabase, type TestDatabase } from '@openeduro/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  PaymentAccount,
  PaymentCharge,
  PaymentEvent,
  PaymentOrder,
  PaymentOrderItem,
  connectStripe,
  paymentSettings,
  refreshPaymentAccount,
  saveStripeKeys,
  stripeScope,
  webhookSecret,
  StripeUnreachable,
  type PaymentDeps,
} from '../src/index';
import { fakeStripe, type FakeStripe } from '../src/testing';

let db: TestDatabase;
let stripe: FakeStripe;
let deps: PaymentDeps;
const box = createSecretBox(randomBytes(32));

beforeAll(async () => {
  db = await createTestDatabase({
    entities: [PaymentAccount, PaymentOrder, PaymentOrderItem, PaymentCharge, PaymentEvent],
  });
});

beforeEach(() => {
  stripe = fakeStripe();
  deps = { gateway: stripe, box, connect: true };
});

afterAll(async () => {
  await db?.drop();
});

const inTenant = <T>(tenantId: string, work: (ctx: TenantContext) => Promise<T>) =>
  withTenant(db.orm, tenantId, (em) => work({ em, tenantId }));

const urls = { returnUrl: 'https://app.test/back', refreshUrl: 'https://app.test/again' };
const KEYS = {
  secretKey: 'sk_test_51AnnaSecret',
  publishableKey: 'pk_test_51AnnaPublic',
  webhookSecret: 'whsec_annaWebhook',
};

describe('payment accounts (PLAN 3, ADR 0030)', () => {
  it('links a new Stripe account through Connect, once, and follows its state', async () => {
    const tenant = randomUUID();
    expect(await inTenant(tenant, (ctx) => paymentSettings(ctx))).toMatchObject({
      mode: null,
      state: 'not-connected',
      methods: [],
    });

    const link = await inTenant(tenant, (ctx) =>
      connectStripe(ctx, deps, { email: 'anna@example.com', ...urls }),
    );
    const [accountId] = [...stripe.accounts.keys()];
    expect(link).toContain(accountId);
    expect(await inTenant(tenant, (ctx) => paymentSettings(ctx))).toMatchObject({
      mode: 'connect',
      state: 'needs-action',
      accountId,
    });

    // Back from Stripe's onboarding: the same account, now able to take payments.
    await inTenant(tenant, (ctx) => connectStripe(ctx, deps, { email: null, ...urls }));
    expect(stripe.accounts.size).toBe(1);
    stripe.setAccount(accountId ?? '', {
      capabilities: { card_payments: 'active', blik_payments: 'active', p24_payments: 'pending' },
    });
    expect(await inTenant(tenant, (ctx) => refreshPaymentAccount(ctx, deps))).toMatchObject({
      state: 'connected',
      methods: ['card', 'blik'],
    });
    expect(await inTenant(tenant, (ctx) => stripeScope(ctx, deps))).toEqual({
      mode: 'connect',
      account: accountId,
    });
  });

  it('needs the installation’s Connect platform to link an account', async () => {
    await expect(
      inTenant(randomUUID(), (ctx) =>
        connectStripe(ctx, { ...deps, connect: false }, { email: null, ...urls }),
      ),
    ).rejects.toMatchObject({ code: 'no-platform' });
  });

  it('takes a platform’s own keys, checked with Stripe and sealed', async () => {
    const tenant = randomUUID();
    stripe.setAccount('acct_own');
    stripe.keys.set(KEYS.secretKey, 'acct_own');

    for (const keys of [
      { ...KEYS, secretKey: 'pk_test_wrong' },
      { ...KEYS, publishableKey: 'pk_live_mismatch' },
      { ...KEYS, webhookSecret: 'secret' },
      { ...KEYS, secretKey: 'sk_test_unknown' },
    ]) {
      await expect(
        inTenant(tenant, (ctx) => saveStripeKeys(ctx, deps, keys)),
      ).rejects.toMatchObject({ code: 'invalid-keys' });
    }

    await inTenant(tenant, (ctx) => saveStripeKeys(ctx, deps, KEYS));
    expect(await inTenant(tenant, (ctx) => paymentSettings(ctx))).toMatchObject({
      mode: 'keys',
      state: 'connected',
      accountId: 'acct_own',
      publishableKey: KEYS.publishableKey,
    });
    const row = await inTenant(tenant, ({ em }) => em.findOneOrFail(PaymentAccount, {}));
    expect(row.sealedSecretKey).not.toContain(KEYS.secretKey);
    expect(row.sealedWebhookSecret).not.toContain(KEYS.webhookSecret);
    expect(await inTenant(tenant, (ctx) => stripeScope(ctx, deps))).toEqual({
      mode: 'keys',
      secretKey: KEYS.secretKey,
    });
    expect(await inTenant(tenant, (ctx) => webhookSecret(ctx, deps))).toBe(KEYS.webhookSecret);
  });

  it('links one account when the creator presses twice, and keeps it when Stripe gives no link', async () => {
    const tenant = randomUUID();
    const connect = () =>
      inTenant(tenant, (ctx) => connectStripe(ctx, deps, { email: null, ...urls }));
    const [one, two] = await Promise.all([connect(), connect()]);
    expect(stripe.accounts.size).toBe(1);
    expect(one).toBe(two);

    const other = randomUUID();
    const accountLink = stripe.accountLink;
    stripe.accountLink = () => Promise.reject(new StripeUnreachable());
    expect(
      await inTenant(other, (ctx) => connectStripe(ctx, deps, { email: null, ...urls })),
    ).toBeNull();
    stripe.accountLink = accountLink;
    expect(stripe.accounts.size).toBe(2);
    expect(await inTenant(other, (ctx) => paymentSettings(ctx))).toMatchObject({
      mode: 'connect',
      state: 'needs-action',
    });
    await inTenant(other, (ctx) => connectStripe(ctx, deps, { email: null, ...urls }));
    expect(stripe.accounts.size).toBe(2);
  });

  it('sells with test keys of an account Stripe has not activated, never with live ones (ADR 0051)', async () => {
    const sandbox = {
      chargesEnabled: false,
      payoutsEnabled: false,
      capabilities: {
        card_payments: 'pending',
        blik_payments: 'inactive',
        p24_payments: 'unrequested',
      },
    };
    const live = {
      ...KEYS,
      secretKey: KEYS.secretKey.replace('test', 'live'),
      publishableKey: KEYS.publishableKey.replace('test', 'live'),
    };
    stripe.keys.set(KEYS.secretKey, 'acct_own');
    stripe.keys.set(live.secretKey, 'acct_own');
    const save = (keys: typeof KEYS) =>
      inTenant(randomUUID(), (ctx) => saveStripeKeys(ctx, deps, keys));

    stripe.setAccount('acct_own', sandbox);
    expect(await save(KEYS)).toMatchObject({
      state: 'connected',
      methods: ['card', 'blik'],
      testMode: true,
    });
    expect(await save(live)).toMatchObject({
      state: 'needs-action',
      methods: [],
      testMode: false,
    });
    // What Stripe waits for long is no reason either: test payments still work.
    stripe.setAccount('acct_own', { ...sandbox, pastDue: ['external_account'] });
    expect(await save(KEYS)).toMatchObject({ state: 'connected' });
    expect(await save(live)).toMatchObject({ state: 'needs-action' });
    // An activated account's report is right, also in test mode.
    stripe.setAccount('acct_own', { ...sandbox, chargesEnabled: true });
    expect(await save(KEYS)).toMatchObject({ state: 'connected', methods: [] });
    // Without the business details, Stripe has nothing to take payments for.
    stripe.setAccount('acct_own', { ...sandbox, detailsSubmitted: false });
    expect(await save(KEYS)).toMatchObject({ state: 'needs-action', methods: [] });
  });

  it('keeps a platform linked through Connect on its account: own keys would leave its orders behind', async () => {
    const tenant = randomUUID();
    stripe.setAccount('acct_own');
    stripe.keys.set(KEYS.secretKey, 'acct_own');
    await inTenant(tenant, (ctx) => connectStripe(ctx, deps, { email: null, ...urls }));

    await expect(inTenant(tenant, (ctx) => saveStripeKeys(ctx, deps, KEYS))).rejects.toMatchObject({
      code: 'not-ready',
    });
    expect(await inTenant(tenant, (ctx) => paymentSettings(ctx))).toMatchObject({
      mode: 'connect',
    });
  });

  it('has no scope or webhook secret without an account', async () => {
    const tenant = randomUUID();
    expect(await inTenant(tenant, (ctx) => stripeScope(ctx, deps))).toBeNull();
    expect(await inTenant(tenant, (ctx) => webhookSecret(ctx, deps))).toBeNull();
  });
});

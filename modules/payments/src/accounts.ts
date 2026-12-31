import type { InferEntity } from '@mikro-orm/core';
import type { SecretBox, TenantContext } from '@openeduro/platform';
import { z } from 'zod';
import { PaymentAccount } from './entity';
import { PaymentError } from './errors';
import { StripeRefused, StripeUnreachable, type StripeGateway, type StripeScope } from './gateway';
import {
  ACCOUNT_STATES,
  accountStateOf,
  activeMethods,
  asTestAccount,
  type AccountState,
  type PaymentMethod,
  type PaymentMode,
  type StripeAccountView,
} from './rules';

/** What the payments module needs from the outside (ADR 0030). */
export interface PaymentDeps {
  gateway: StripeGateway;
  /** ENCRYPTION_KEY's box, for a platform's own keys. */
  box: SecretBox;
  /** Whether the installation is a Stripe Connect platform (STRIPE_SECRET_KEY is set). */
  connect: boolean;
}

export interface PaymentSettings {
  mode: PaymentMode | null;
  state: AccountState;
  methods: PaymentMethod[];
  accountId: string | null;
  /** `keys` mode: the platform's own publishable key for the checkout. */
  publishableKey: string | null;
  /** The platform's own keys are test keys: only test payments, no real money (ADR 0051). */
  testMode: boolean;
}

type AccountRow = InferEntity<typeof PaymentAccount>;

const SECRET_KEY = /^sk_(test|live)_[A-Za-z0-9]{8,247}$/;
const PUBLISHABLE_KEY = /^pk_(test|live)_[A-Za-z0-9]{8,247}$/;
const WEBHOOK_SECRET = /^whsec_[A-Za-z0-9]{8,247}$/;

const KEYS_SCHEMA = z
  .object({
    secretKey: z.string().trim().regex(SECRET_KEY),
    publishableKey: z.string().trim().regex(PUBLISHABLE_KEY),
    webhookSecret: z.string().trim().regex(WEBHOOK_SECRET),
  })
  // Both keys of the same mode: a test key with a live one would take no payments.
  .refine(({ secretKey, publishableKey }) => secretKey.slice(3, 7) === publishableKey.slice(3, 7));
export type StripeKeysInput = z.input<typeof KEYS_SCHEMA>;

const sealContext = (tenantId: string, field: string) => `payments:${tenantId}:${field}`;

const isMethod = (value: string): value is PaymentMethod =>
  value === 'card' || value === 'blik' || value === 'p24';

async function accountRow({ em }: TenantContext): Promise<AccountRow | null> {
  return em.findOne(PaymentAccount, {});
}

/** The platform's account is set up one request at a time (two presses would create two Stripe accounts). */
async function lockAccount({ em, tenantId }: TenantContext): Promise<void> {
  await em.execute('select pg_advisory_xact_lock(hashtextextended(?, 0))', [
    `payments-account:${tenantId}`,
  ]);
}

/** Own test keys; the secret key is of the same mode (`KEYS_SCHEMA`). */
const usesTestKeys = ({ mode, publishableKey }: AccountRow) =>
  mode === 'keys' && Boolean(publishableKey?.startsWith('pk_test_'));

function settingsOf(row: AccountRow | null): PaymentSettings {
  if (!row) {
    return {
      mode: null,
      state: 'not-connected',
      methods: [],
      accountId: null,
      publishableKey: null,
      testMode: false,
    };
  }
  return {
    mode: row.mode === 'keys' ? 'keys' : 'connect',
    state: ACCOUNT_STATES.find((state) => state === row.state) ?? 'not-connected',
    methods: row.methods.filter(isMethod),
    accountId: row.stripeAccountId ?? null,
    publishableKey: row.publishableKey ?? null,
    testMode: usesTestKeys(row),
  };
}

/** Stripe's refusals and silences as the module's errors. */
async function asked<T>(call: () => Promise<T>, refused: PaymentError): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (error instanceof StripeRefused) throw refused;
    if (error instanceof StripeUnreachable) throw new PaymentError('stripe-unreachable');
    throw error;
  }
}

function applyAccount(row: AccountRow, read: StripeAccountView): void {
  const account = usesTestKeys(row) ? asTestAccount(read) : read;
  row.state = accountStateOf(account);
  row.methods = activeMethods(account);
}

function newRow({ em, tenantId }: TenantContext, mode: PaymentMode): AccountRow {
  return em.create(PaymentAccount, {
    tenantId,
    mode,
    stripeAccountId: null,
    state: 'not-connected',
    methods: [],
    publishableKey: null,
    sealedSecretKey: null,
    sealedWebhookSecret: null,
  });
}

/** The platform's payment settings (mockup SettingsPayments): how it takes payments and in what state. */
export async function paymentSettings(context: TenantContext): Promise<PaymentSettings> {
  return settingsOf(await accountRow(context));
}

/**
 * Stripe's onboarding for the platform's account under the installation's Connect platform: the account is created
 * the first time (the creator's own, full-dashboard account), and every call gives a new onboarding link. Null when
 * Stripe gave no link now: the account is kept, and the next call asks again.
 */
export async function connectStripe(
  context: TenantContext,
  deps: PaymentDeps,
  { email, returnUrl, refreshUrl }: { email: string | null; returnUrl: string; refreshUrl: string },
): Promise<string | null> {
  if (!deps.connect) throw new PaymentError('no-platform');
  await lockAccount(context);
  const existing = await accountRow(context);
  if (existing && existing.mode !== 'connect') throw new PaymentError('not-ready');
  const row = existing ?? newRow(context, 'connect');
  if (!row.stripeAccountId) {
    const { id } = await asked(
      () => deps.gateway.createAccount({ tenantId: context.tenantId, email }),
      new PaymentError('stripe-unreachable'),
    );
    row.stripeAccountId = id;
    row.state = 'needs-action';
    await context.em.flush();
  }
  const account = row.stripeAccountId;
  // A failed link must not roll the new account back: it would be lost, and the next press would make another.
  return deps.gateway
    .accountLink(account, { refresh: refreshUrl, return: returnUrl })
    .catch((error: unknown) => {
      if (error instanceof StripeRefused || error instanceof StripeUnreachable) return null;
      throw error;
    });
}

function scopeOf(row: AccountRow, deps: PaymentDeps, tenantId: string): StripeScope | null {
  if (row.mode === 'keys') {
    return row.sealedSecretKey
      ? {
          mode: 'keys',
          secretKey: deps.box.open(row.sealedSecretKey, sealContext(tenantId, 'secret-key')),
        }
      : null;
  }
  return row.stripeAccountId ? { mode: 'connect', account: row.stripeAccountId } : null;
}

/** Reads the account's state from Stripe again (back from onboarding, or on `account.updated`). */
export async function refreshPaymentAccount(
  context: TenantContext,
  deps: PaymentDeps,
): Promise<PaymentSettings> {
  const row = await accountRow(context);
  const scope = row ? scopeOf(row, deps, context.tenantId) : null;
  if (!row || !scope) return settingsOf(row);
  const account = await asked(
    () => deps.gateway.retrieveAccount(scope),
    new PaymentError('not-ready'),
  );
  applyAccount(row, account);
  await context.em.flush();
  return settingsOf(row);
}

/**
 * The platform's own Stripe keys (a self-hosted installation without a Connect platform, ADR 0030): checked with
 * Stripe, then sealed with ENCRYPTION_KEY. The publishable key is not secret: the checkout page shows it.
 */
export async function saveStripeKeys(
  context: TenantContext,
  deps: PaymentDeps,
  input: StripeKeysInput,
): Promise<PaymentSettings> {
  const keys = KEYS_SCHEMA.safeParse(input);
  if (!keys.success) throw new PaymentError('invalid-keys');
  const { secretKey, publishableKey, webhookSecret: secret } = keys.data;
  await lockAccount(context);
  const existing = await accountRow(context);
  // A linked Connect account stays: its orders are refunded and followed on it.
  if (existing?.mode === 'connect' && existing.stripeAccountId) {
    throw new PaymentError('not-ready');
  }
  const account = await asked(
    () => deps.gateway.retrieveAccount({ mode: 'keys', secretKey }),
    new PaymentError('invalid-keys'),
  );
  const { tenantId } = context;
  const row = existing ?? newRow(context, 'keys');
  row.mode = 'keys';
  row.stripeAccountId = account.id;
  row.publishableKey = publishableKey;
  row.sealedSecretKey = deps.box.seal(secretKey, sealContext(tenantId, 'secret-key'));
  row.sealedWebhookSecret = deps.box.seal(secret, sealContext(tenantId, 'webhook-secret'));
  applyAccount(row, account);
  await context.em.flush();
  return settingsOf(row);
}

/** Who the module's Stripe calls act for on this platform, or null without an account. */
export async function stripeScope(
  context: TenantContext,
  deps: PaymentDeps,
): Promise<StripeScope | null> {
  const row = await accountRow(context);
  return row ? scopeOf(row, deps, context.tenantId) : null;
}

/** The webhook secret of a platform's own keys, to check its Stripe events; null in `connect` mode. */
export async function webhookSecret(
  context: TenantContext,
  deps: PaymentDeps,
): Promise<string | null> {
  const row = await accountRow(context);
  if (row?.mode !== 'keys' || !row.sealedWebhookSecret) return null;
  return deps.box.open(row.sealedWebhookSecret, sealContext(context.tenantId, 'webhook-secret'));
}

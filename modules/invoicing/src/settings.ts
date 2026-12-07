import { UniqueConstraintViolationException, type InferEntity } from '@mikro-orm/core';
import type { SecretBox, TenantContext } from '@openeduro/platform';
import { z } from 'zod';
import { InvoicingConnection, InvoicingSettings, InvoicingVatRate } from './entity';
import { InvoicingError } from './errors';
import { accountOf, bindClient, type Credentials, type ProviderClients } from './provider';
import type { TenantTransactions } from './transactions';
import {
  BUILT_IN_VAT_RATES,
  CUSTOM_VAT_RATES_MAX,
  DEFAULT_VAT_RATE,
  EXEMPTION_BASES,
  INVOICING_PROVIDERS,
  PROVIDER_SECRETS,
  VAT_PERCENT_SCALE,
  type ExemptionBasis,
  type InvoicingProvider,
  type ProviderSecret,
  type VatRate,
} from './rules';
import {
  CONNECTION_SCHEMA,
  INVOICING_SETTINGS_SCHEMA,
  VAT_RATE_SCHEMA,
  type ConnectionInput,
  type InvoicingSettingsInput,
  type VatRateInput,
} from './schemas';

/** What the invoicing module needs from the outside: ENCRYPTION_KEY's box and the services' clients. */
export interface InvoicingDeps {
  box: SecretBox;
  clients: ProviderClients;
}

export interface InvoicingSettingsView {
  /** The connected service without its keys; null when none is connected. */
  connection: {
    provider: InvoicingProvider;
    /** Fakturownia's account prefix or wFirma's company id; null for inFakt. */
    account: string | null;
    sandbox: boolean;
    verifiedAt: Date;
  } | null;
  defaultRate: string;
  exemptionBasis: ExemptionBasis | null;
  /** The built-in rates, then the platform's own. */
  rates: VatRate[];
}

type ConnectionRow = InferEntity<typeof InvoicingConnection>;
type ConnectionData = z.output<typeof CONNECTION_SCHEMA>;

/** The sealing context of a connection's keys: bound to its platform and service. */
const sealContext = (tenantId: string, provider: InvoicingProvider) =>
  `invoicing-connection:${tenantId}:${provider}`;

const providerOf = (value: string): InvoicingProvider | null =>
  INVOICING_PROVIDERS.find((provider) => provider === value) ?? null;

type Secrets = Record<ProviderSecret, string>;

/** The secret fields of a service, as strings (empty when absent); the other services' fields stay empty. */
function secretsOf(
  source: Readonly<Record<string, unknown>>,
  provider: InvoicingProvider,
): Secrets {
  const field = (name: ProviderSecret) => {
    const value = PROVIDER_SECRETS[provider].some((each) => each === name) ? source[name] : '';
    return typeof value === 'string' ? value : '';
  };
  return {
    apiToken: field('apiToken'),
    apiKey: field('apiKey'),
    accessKey: field('accessKey'),
    secretKey: field('secretKey'),
    appKey: field('appKey'),
  };
}

/** The sealed secrets, opened: a JSON object of strings. */
const OPENED_SECRETS = z.record(z.string(), z.unknown());

function credentialsOf(
  provider: InvoicingProvider,
  { account, sandbox }: { account: string | null; sandbox: boolean },
  secrets: Secrets,
): Credentials {
  switch (provider) {
    case 'fakturownia':
      return { provider, prefix: account ?? '', apiToken: secrets.apiToken };
    case 'infakt':
      return { provider, apiKey: secrets.apiKey, sandbox };
    case 'wfirma':
      return {
        provider,
        companyId: account ?? '',
        accessKey: secrets.accessKey,
        secretKey: secrets.secretKey,
        appKey: secrets.appKey,
      };
  }
}

/** What of a connection is not secret: the account shown in the settings, and inFakt's sandbox. */
function publicPart(data: ConnectionData): { account: string | null; sandbox: boolean } {
  switch (data.provider) {
    case 'fakturownia':
      return { account: data.prefix, sandbox: false };
    case 'infakt':
      return { account: null, sandbox: data.sandbox };
    case 'wfirma':
      return { account: data.companyId, sandbox: false };
  }
}

/**
 * The platform's service with its keys opened, or null when it has none, or when its keys no longer open (e.g. after
 * ENCRYPTION_KEY changed): then the creator enters them again, like the video keys (ADR 0025).
 */
export async function openConnection(
  context: TenantContext,
  { box }: Pick<InvoicingDeps, 'box'>,
): Promise<Credentials | null> {
  const row: ConnectionRow | null = await context.em.findOne(InvoicingConnection, {});
  const provider = row ? providerOf(row.provider) : null;
  if (!row || !provider) return null;
  try {
    const secrets = OPENED_SECRETS.safeParse(
      JSON.parse(box.open(row.credentials, sealContext(context.tenantId, provider))),
    );
    if (!secrets.success) return null;
    return credentialsOf(
      provider,
      { account: row.account ?? null, sandbox: row.sandbox },
      secretsOf(secrets.data, provider),
    );
  } catch {
    return null;
  }
}

/**
 * Connects the platform's invoicing service (ADR 0033): its keys are checked with the service, then sealed and saved;
 * keys left empty keep the saved ones of the same service. The saved keys are read in one short transaction and the
 * new ones saved in another: the service is asked with no transaction open (`transactions` opens them, e.g.
 * `withTenant`). Owners and admins only (the caller checks).
 */
export async function connectInvoicing(
  transactions: TenantTransactions,
  deps: InvoicingDeps,
  input: ConnectionInput,
): Promise<void> {
  const data = CONNECTION_SCHEMA.parse(input);
  const visible = publicPart(data);
  const saved = await transactions((context) => openConnection(context, deps));
  const given = secretsOf(data, data.provider);
  // Saved keys are kept for the same account only: never sent to another one (another prefix, company or sandbox).
  const sameAccount =
    saved !== null && accountOf(saved) === accountOf(credentialsOf(data.provider, visible, given));
  const kept = saved && sameAccount ? secretsOf(saved, data.provider) : null;
  const fields = PROVIDER_SECRETS[data.provider];
  const pick = (field: ProviderSecret) =>
    fields.some((each) => each === field) ? given[field] || kept?.[field] || '' : '';
  const secrets: Secrets = {
    apiToken: pick('apiToken'),
    apiKey: pick('apiKey'),
    accessKey: pick('accessKey'),
    secretKey: pick('secretKey'),
    appKey: pick('appKey'),
  };
  const missing = fields.filter((field) => !secrets[field]);
  if (missing.length > 0) throw new InvoicingError('credentials-required', missing);

  const check = await bindClient(
    deps.clients,
    credentialsOf(data.provider, visible, secrets),
  ).verify();
  if (check !== 'ok') throw new InvoicingError(check);

  await transactions(async (context) => {
    const sealed = deps.box.seal(
      // The service's own fields only.
      JSON.stringify(Object.fromEntries(fields.map((field) => [field, secrets[field]]))),
      sealContext(context.tenantId, data.provider),
    );
    const fieldsToSave = {
      provider: data.provider,
      ...visible,
      credentials: sealed,
      verifiedAt: new Date(),
    };
    const row = await context.em.findOne(InvoicingConnection, {});
    if (row) Object.assign(row, fieldsToSave);
    else context.em.create(InvoicingConnection, { tenantId: context.tenantId, ...fieldsToSave });
    await context.em.flush();
  });
}

/** Disconnects the service: its keys are deleted. Documents already issued stay at the service. */
export async function disconnectInvoicing(context: TenantContext): Promise<void> {
  const row = await context.em.findOne(InvoicingConnection, {});
  if (!row) return;
  context.em.remove(row);
  await context.em.flush();
}

const rateOfRow = (row: InferEntity<typeof InvoicingVatRate>): VatRate => ({
  code: row.code,
  percent: row.percentBasisPoints / VAT_PERCENT_SCALE,
  builtIn: false,
});

/** The platform's VAT rates: the built-in ones, then its own in the order they were added. */
export async function vatRates({ em }: TenantContext): Promise<VatRate[]> {
  const custom = await em.find(
    InvoicingVatRate,
    {},
    { orderBy: { createdAt: 'asc', code: 'asc' } },
  );
  return [...BUILT_IN_VAT_RATES, ...custom.map(rateOfRow)];
}

/** A rate of the platform by its code, or null. */
export async function vatRate(context: TenantContext, code: string): Promise<VatRate | null> {
  return (await vatRates(context)).find((rate) => rate.code === code) ?? null;
}

/** The default rate and the exemption basis (23% and none until saved). */
export async function vatSettings({
  em,
}: TenantContext): Promise<{ defaultRate: string; exemptionBasis: ExemptionBasis | null }> {
  const row = await em.findOne(InvoicingSettings, {});
  return {
    defaultRate: row?.defaultRate ?? DEFAULT_VAT_RATE,
    exemptionBasis: EXEMPTION_BASES.find((basis) => basis === row?.exemptionBasis) ?? null,
  };
}

/** The settings' invoicing section: the connected service (never its keys), VAT settings and rates. */
export async function getInvoicingSettings(context: TenantContext): Promise<InvoicingSettingsView> {
  const row = await context.em.findOne(InvoicingConnection, {});
  const provider = row ? providerOf(row.provider) : null;
  return {
    connection:
      row && provider
        ? {
            provider,
            account: row.account ?? null,
            sandbox: row.sandbox,
            verifiedAt: row.verifiedAt,
          }
        : null,
    ...(await vatSettings(context)),
    rates: await vatRates(context),
  };
}

/** Saves the default VAT rate (one of the platform's rates) and the exemption basis of a VAT-exempt seller. */
export async function saveInvoicingSettings(
  context: TenantContext,
  input: InvoicingSettingsInput,
): Promise<void> {
  const data = INVOICING_SETTINGS_SCHEMA.parse(input);
  if (!(await vatRate(context, data.defaultRate))) throw new InvoicingError('unknown-rate');
  const row = await context.em.findOne(InvoicingSettings, {});
  if (row) Object.assign(row, data);
  else context.em.create(InvoicingSettings, { tenantId: context.tenantId, ...data });
  await context.em.flush();
}

/** Adds a custom VAT rate; its code is unique among the built-in and custom rates. */
export async function addVatRate(context: TenantContext, input: VatRateInput): Promise<VatRate> {
  const { code, percent } = VAT_RATE_SCHEMA.parse(input);
  const { em } = context;
  if (await vatRate(context, code)) throw new InvoicingError('rate-exists');
  if ((await em.count(InvoicingVatRate, {})) >= CUSTOM_VAT_RATES_MAX) {
    throw new InvoicingError('too-many-rates');
  }
  const row = em.create(InvoicingVatRate, {
    tenantId: context.tenantId,
    code,
    percentBasisPoints: Math.round(percent * VAT_PERCENT_SCALE),
  });
  try {
    await em.flush();
  } catch (error) {
    // Added meanwhile by another request.
    if (error instanceof UniqueConstraintViolationException)
      throw new InvoicingError('rate-exists');
    throw error;
  }
  return rateOfRow(row);
}

/** Deletes a custom rate; built-in rates stay, and the default rate is refused. */
export async function deleteVatRate(context: TenantContext, code: string): Promise<void> {
  const wanted = code.trim().toLowerCase();
  const row = await context.em.findOne(InvoicingVatRate, { code: wanted });
  if (!row) throw new InvoicingError('unknown-rate');
  if ((await vatSettings(context)).defaultRate === wanted) throw new InvoicingError('rate-in-use');
  context.em.remove(row);
  await context.em.flush();
}

// Browser-safe: the settings' forms import this file, so it takes nothing from the invoicing module's entry point
// (which loads the database layer) except types. The module checks everything again.
import type { ConnectionInput, VatRateInput } from '@openeduro/invoicing';
import {
  DOCUMENT_STATUSES,
  EXEMPTION_BASES,
  FAKTUROWNIA_PREFIX,
  PROVIDER_KEY,
  PROVIDER_SECRETS,
  VAT_PERCENT_MAX,
  VAT_PERCENT_SCALE,
  VAT_RATE_CODE,
  VAT_RATE_CODE_MAX_LENGTH,
  WFIRMA_COMPANY_ID,
  type DocumentError,
  type DocumentStatus,
  type EmailStatus,
  type ExemptionBasis,
  type InvoicingProvider,
  type ProviderSecret,
} from '@openeduro/invoicing/rules';
import { calendarDay } from './calendar';
import { errorNamed } from './course-forms';
import { sellerErrors, type OnboardingFieldError, type SellerValues } from './onboarding-forms';
import { PAYMENT_SETTINGS_PATH } from './payment-forms';

// The invoicing sections of the settings "Płatności i faktury" (PLAN 3 invoicing, ADR 0033): the invoice data, the VAT
// rates, the invoicing service, the documents, the CSV of paid orders and the sales record of an unregistered seller.
// Messages live under `web.settings.invoicing`; the module's own (`invoicing`) name its refusals and labels.

/* ------------------------------------------------------------------------------------------- the service */

/** Every field of the connection form; only the chosen service's are shown and sent. */
export interface ConnectionValues {
  provider: InvoicingProvider | '';
  /** Fakturownia: the account's address, `<prefix>.fakturownia.pl`. */
  prefix: string;
  apiToken: string;
  /** inFakt. */
  apiKey: string;
  sandbox: boolean;
  /** wFirma. */
  companyId: string;
  accessKey: string;
  secretKey: string;
  appKey: string;
}
export type ConnectionField = 'provider' | 'prefix' | 'companyId' | ProviderSecret;
export type ConnectionErrorKey = 'required' | 'chooseProvider' | 'prefix' | 'companyId' | 'key';
export type ConnectionErrors = Partial<Record<ConnectionField, { key: ConnectionErrorKey }>>;

/** The fields of each service, in the form's order. */
export const CONNECTION_FIELDS: Readonly<
  Record<InvoicingProvider, readonly Exclude<ConnectionField, 'provider'>[]>
> = {
  fakturownia: ['prefix', 'apiToken'],
  infakt: ['apiKey'],
  wfirma: ['companyId', 'accessKey', 'secretKey', 'appKey'],
};

export function emptyConnection(): ConnectionValues {
  return {
    provider: '',
    prefix: '',
    apiToken: '',
    apiKey: '',
    sandbox: false,
    companyId: '',
    accessKey: '',
    secretKey: '',
    appKey: '',
  };
}

/** The keys of every service: switching the service forgets those typed for another one. */
const ALL_SECRETS = [...new Set(Object.values(PROVIDER_SECRETS).flat())];

/** The form with another service chosen: keys typed for a different service are not kept in the form. */
export function withProvider(
  values: ConnectionValues,
  provider: InvoicingProvider | '',
): ConnectionValues {
  if (provider === values.provider) return values;
  const forgotten = Object.fromEntries(ALL_SECRETS.map((field) => [field, '']));
  return { ...values, ...forgotten, provider };
}

/** The account of a Fakturownia address, however it is pasted: `anna`, `anna.fakturownia.pl` or its full URL. */
export function fakturowniaPrefix(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\.fakturownia\.pl(?:[/?#].*)?$/, '');
}

/**
 * What the connection form refuses before it is sent. Empty key fields keep the saved keys of the same service
 * (the screen never shows them), so they are required only for a service that has none saved.
 */
export function connectionErrors(
  values: ConnectionValues,
  saved: { provider: InvoicingProvider } | null,
): ConnectionErrors {
  const { provider } = values;
  if (provider === '') return { provider: { key: 'chooseProvider' } };
  const errors: ConnectionErrors = {};
  if (provider === 'fakturownia') {
    const prefix = fakturowniaPrefix(values.prefix);
    if (prefix === '') errors.prefix = { key: 'required' };
    else if (!FAKTUROWNIA_PREFIX.test(prefix)) errors.prefix = { key: 'prefix' };
  }
  if (provider === 'wfirma') {
    const companyId = values.companyId.trim();
    if (companyId === '') errors.companyId = { key: 'required' };
    else if (!WFIRMA_COMPANY_ID.test(companyId)) errors.companyId = { key: 'companyId' };
  }
  const keep = saved?.provider === provider;
  for (const field of PROVIDER_SECRETS[provider]) {
    const value = values[field].trim();
    if (value === '') {
      if (!keep) errors[field] = { key: 'required' };
    } else if (!PROVIDER_KEY.test(value)) {
      errors[field] = { key: 'key' };
    }
  }
  return errors;
}

/** The chosen service's fields, as CONNECTION_SCHEMA takes them. */
export function connectionPayload(values: ConnectionValues): ConnectionInput {
  switch (values.provider) {
    case 'infakt':
      return { provider: 'infakt', apiKey: values.apiKey.trim(), sandbox: values.sandbox };
    case 'wfirma':
      return {
        provider: 'wfirma',
        companyId: values.companyId.trim(),
        accessKey: values.accessKey.trim(),
        secretKey: values.secretKey.trim(),
        appKey: values.appKey.trim(),
      };
    default:
      return {
        provider: 'fakturownia',
        prefix: fakturowniaPrefix(values.prefix),
        apiToken: values.apiToken.trim(),
      };
  }
}

export type ConnectionNotice = 'invalid-credentials' | 'unreachable' | 'unexpected';
export type ConnectionFailure =
  { kind: 'fields'; fields: ConnectionErrors } | { kind: 'notice'; notice: ConnectionNotice };

/** Turns what the connection action caught into the form's view; the service's refusal shows in the form. */
export function connectionFailure(error: unknown): ConnectionFailure {
  const refused = errorNamed(error, 'InvoicingError');
  const code = refused?.code;
  if (code === 'invalid-credentials' || code === 'unreachable') {
    return { kind: 'notice', notice: code };
  }
  if (code === 'credentials-required' && Array.isArray(refused?.fields)) {
    const fields: ConnectionErrors = {};
    for (const field of refused.fields as ProviderSecret[]) fields[field] = { key: 'required' };
    return { kind: 'fields', fields };
  }
  return { kind: 'notice', notice: 'unexpected' };
}

/* ------------------------------------------------------------------------------------------- VAT rates */

export interface VatRateValues {
  code: string;
  /** As typed: `8,5` or `8.5`. */
  percent: string;
}
export type VatRateErrorKey =
  | 'required'
  | 'code'
  | 'codeLength'
  | 'rateExists'
  | 'percent'
  | 'percentRange'
  | 'percentPrecision';
export type VatRateErrors = Partial<
  Record<keyof VatRateValues, { key: VatRateErrorKey; values?: Record<string, number> }>
>;

const DECIMAL = /^\d+(?:[.,]\d+)?$/;

/** A percent written the Polish (`8,5`) or the English way (`8.5`); null when it is no number. */
export function parsePercent(text: string): number | null {
  const value = text.trim();
  return DECIMAL.test(value) ? Number(value.replace(',', '.')) : null;
}

const rateCode = (code: string) => code.trim().toLowerCase();

export function vatRateErrors(
  values: VatRateValues,
  rates: readonly { code: string }[],
): VatRateErrors {
  const errors: VatRateErrors = {};
  const code = rateCode(values.code);
  if (code === '') errors.code = { key: 'required' };
  else if (code.length > VAT_RATE_CODE_MAX_LENGTH) {
    errors.code = { key: 'codeLength', values: { max: VAT_RATE_CODE_MAX_LENGTH } };
  } else if (!VAT_RATE_CODE.test(code)) errors.code = { key: 'code' };
  else if (rates.some((rate) => rate.code === code)) errors.code = { key: 'rateExists' };

  const percent = parsePercent(values.percent);
  if (values.percent.trim() === '') errors.percent = { key: 'required' };
  else if (percent === null) errors.percent = { key: 'percent' };
  else if (percent > VAT_PERCENT_MAX) {
    errors.percent = { key: 'percentRange', values: { max: VAT_PERCENT_MAX } };
  } else if (!Number.isInteger(Number((percent * VAT_PERCENT_SCALE).toFixed(6)))) {
    errors.percent = { key: 'percentPrecision' };
  }
  return errors;
}

export function vatRatePayload(values: VatRateValues): VatRateInput {
  return { code: rateCode(values.code), percent: parsePercent(values.percent) ?? Number.NaN };
}

export type RateNotice = 'too-many-rates' | 'rate-in-use' | 'unknown-rate' | 'unexpected';
export type RateFailure =
  { kind: 'fields'; fields: VatRateErrors } | { kind: 'notice'; notice: RateNotice };

export function rateFailure(error: unknown): RateFailure {
  const code = errorNamed(error, 'InvoicingError')?.code;
  if (code === 'rate-exists') return { kind: 'fields', fields: { code: { key: 'rateExists' } } };
  if (code === 'too-many-rates' || code === 'rate-in-use' || code === 'unknown-rate') {
    return { kind: 'notice', notice: code };
  }
  return { kind: 'notice', notice: 'unexpected' };
}

/* ------------------------------------------------------------------------------------------ invoice data */

/** "Dane do faktur": the seller (the onboarding step's fields), the exemption basis and the default rate. */
export interface InvoiceDataValues {
  seller: SellerValues;
  exemptionBasis: string;
  defaultRate: string;
}
export type InvoiceSettingsErrorKey = 'chooseExemption' | 'chooseRate';
export interface InvoiceDataErrors {
  /** The onboarding step's errors (`web.onboarding.errors`). */
  seller: Partial<Record<string, OnboardingFieldError>>;
  settings: Partial<Record<'exemptionBasis' | 'defaultRate', { key: InvoiceSettingsErrorKey }>>;
}

/** A business that charges VAT: its invoices carry the default rate. */
const chargesVat = (seller: SellerValues) =>
  seller.kind !== 'private' && seller.vatStatus === 'active';
/** A business exempt from VAT: its invoices carry `zw` with the basis. */
const isExempt = (seller: SellerValues) =>
  seller.kind !== 'private' && seller.vatStatus === 'exempt';

export function invoiceDataErrors(
  values: InvoiceDataValues,
  rateCodes: readonly string[],
): InvoiceDataErrors {
  const settings: InvoiceDataErrors['settings'] = {};
  if (chargesVat(values.seller) && !rateCodes.includes(values.defaultRate)) {
    settings.defaultRate = { key: 'chooseRate' };
  }
  if (
    isExempt(values.seller) &&
    !EXEMPTION_BASES.some((basis) => basis === values.exemptionBasis)
  ) {
    settings.exemptionBasis = { key: 'chooseExemption' };
  }
  return { seller: sellerErrors(values.seller), settings };
}

/**
 * What INVOICING_SETTINGS_SCHEMA gets: the chosen default rate of a VAT payer (the saved one otherwise, which only a
 * VAT payer's invoices use) and the basis of an exempt business.
 */
export function invoicingSettingsPayload(
  values: InvoiceDataValues,
  saved: { defaultRate: string },
): { defaultRate: string; exemptionBasis: ExemptionBasis | null } {
  return {
    defaultRate: chargesVat(values.seller) ? values.defaultRate : saved.defaultRate,
    exemptionBasis: isExempt(values.seller)
      ? (EXEMPTION_BASES.find((basis) => basis === values.exemptionBasis) ?? null)
      : null,
  };
}

/* ------------------------------------------------------------------------------------------- documents */

export const DOCUMENTS_PAGE_SIZE = 10;

type SearchParams = Record<string, string | string[] | undefined>;
const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/** The documents list's filter and page, from the address (`documents`, `documentsPage`). */
export function documentsView(params: SearchParams): {
  status: DocumentStatus | null;
  page: number;
} {
  const status = DOCUMENT_STATUSES.find((each) => each === first(params.documents)) ?? null;
  const page = Number(first(params.documentsPage));
  return { status, page: Number.isInteger(page) && page > 1 ? page : 1 };
}

/** The address's query with some parameters changed (null removes one), the others kept. */
export function withParams(
  current: URLSearchParams,
  changes: Record<string, string | null>,
): string {
  const next = new URLSearchParams(current);
  for (const [name, value] of Object.entries(changes)) {
    if (value === null) next.delete(name);
    else next.set(name, value);
  }
  const query = next.toString();
  return query ? `?${query}` : '';
}

/** `confirm`: the service may have created the document (`unconfirmed`), so "Ponów" asks to check there first. */
export type RetryKind = 'document' | 'confirm' | 'email' | null;

/**
 * "Ponów": a failed document is issued again, an issued one the service could not e-mail is e-mailed again (the
 * module's `retryDocument` decides; this only shows the button). One the service may have created is tried again
 * only once the creator confirms they checked in the service that it was not.
 */
export function documentRetry({
  status,
  emailStatus,
  errorCode,
}: {
  status: DocumentStatus;
  emailStatus: EmailStatus | null;
  errorCode: DocumentError | null;
}): RetryKind {
  if (status === 'failed') return errorCode === 'unconfirmed' ? 'confirm' : 'document';
  return status === 'issued' && emailStatus === 'failed' ? 'email' : null;
}

export type RetryNotice = 'not-found' | 'not-retryable' | 'confirmation-required' | 'unexpected';

/** What "Ponów" shows of what the retry action caught: the module's refusals, or the screen's own failure. */
export function retryFailure(error: unknown): RetryNotice {
  const code = errorNamed(error, 'InvoicingError')?.code;
  return code === 'not-found' || code === 'not-retryable' || code === 'confirmation-required'
    ? code
    : 'unexpected';
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);

/** The service's page of a document, only when it is a web page (https, or the e2e stub on this machine). */
export function documentLink(link: string | null): string | null {
  if (!link || !URL.canParse(link)) return null;
  const url = new URL(link);
  const web =
    url.protocol === 'https:' || (url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname));
  return web ? url.href : null;
}

/* ------------------------------------------------------------------------------- CSV of paid orders */

/** The longest period of one CSV: `PAID_ORDERS_CSV_MAX_DAYS` of `@openeduro/app` (its entry point loads the database). */
export const PAID_ORDERS_MAX_DAYS = 366;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface RangeValues {
  from: string;
  to: string;
}
export type RangeErrorKey = 'required' | 'date' | 'beforeFrom' | 'tooLong' | 'tooManyOrders';
export type RangeErrors = Partial<
  Record<keyof RangeValues, { key: RangeErrorKey; values?: Record<string, number> }>
>;

/** A calendar day `YYYY-MM-DD` that exists. */
function isDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

/** The checks of PAID_ORDERS_RANGE_SCHEMA, as the form shows them. */
export function rangeErrors(values: RangeValues): RangeErrors {
  const errors: RangeErrors = {};
  for (const field of ['from', 'to'] as const) {
    const value = values[field].trim();
    if (value === '') errors[field] = { key: 'required' };
    else if (!isDay(value)) errors[field] = { key: 'date' };
  }
  if (errors.from || errors.to) return errors;
  const days = (Date.parse(values.to) - Date.parse(values.from)) / DAY_MS;
  if (days < 0) return { to: { key: 'beforeFrom' } };
  if (days >= PAID_ORDERS_MAX_DAYS) {
    return { to: { key: 'tooLong', values: { max: PAID_ORDERS_MAX_DAYS } } };
  }
  return {};
}

/** This month up to today, in the platform's time zone: what the form starts with. */
export function monthToDate(now: Date, timeZone: string): RangeValues {
  const today = calendarDay(now, timeZone);
  return { from: `${today.slice(0, 8)}01`, to: today };
}

export const PAID_ORDERS_CSV_PATH = `${PAYMENT_SETTINGS_PATH}/paid-orders`;
export const SALES_RECORD_CSV_PATH = `${PAYMENT_SETTINGS_PATH}/sales-record`;

export function paidOrdersHref({ from, to }: RangeValues): string {
  return `${PAID_ORDERS_CSV_PATH}?${new URLSearchParams({ from, to }).toString()}`;
}

/** A download's file name of letters, digits and dashes only, whatever the parts hold. */
export function csvFilename(...parts: string[]): string {
  return `${parts.map((part) => part.toLowerCase().replace(/[^a-z0-9-]/g, '')).join('-')}.csv`;
}

/** What the CSV routes answer when they refuse a period: more paid orders than one file takes. */
export const TOO_MANY_ORDERS = 'too-many-orders';

/** The file name the route gave (`Content-Disposition`), if it is one `csvFilename` makes; `fallback` otherwise. */
export function csvDownloadName(disposition: string | null, fallback: string): string {
  const name = /filename="([^"]*)"/.exec(disposition ?? '')?.[1] ?? '';
  return /^[a-z0-9-]+\.csv$/.test(name) ? name : fallback;
}

export type CsvNotice = 'invalid' | 'forbidden' | 'notAvailable' | 'unexpected';
export type CsvFailure =
  | {
      kind: 'field';
      field: keyof RangeValues;
      error: { key: 'tooManyOrders'; values: { max: number } };
    }
  | { kind: 'notice'; notice: CsvNotice };

const CSV_NOTICES: Readonly<Record<number, CsvNotice>> = {
  400: 'invalid',
  403: 'forbidden',
  404: 'notAvailable',
};

/**
 * Why a CSV route sent no file, as its form shows it: a period with more paid orders than one file takes under its end
 * date (with the most it takes), anything else above the form.
 */
export function csvFailure(status: number, body: unknown): CsvFailure {
  if (status === 422 && typeof body === 'object' && body !== null) {
    const { error, max } = body as { error?: unknown; max?: unknown };
    if (error === TOO_MANY_ORDERS && typeof max === 'number') {
      return { kind: 'field', field: 'to', error: { key: 'tooManyOrders', values: { max } } };
    }
  }
  return { kind: 'notice', notice: CSV_NOTICES[status] ?? 'unexpected' };
}

/* --------------------------------------------------------------------------------------- sales record */

export interface Quarter {
  year: number;
  quarter: number;
}

const MONTHS_PER_QUARTER = 3;
const QUARTERS = 4;

/** The quarter of an instant in the platform's time zone. */
export function quarterOf(at: Date, timeZone: string): Quarter {
  const [year = 0, month = 1] = calendarDay(at, timeZone).split('-').map(Number);
  return { year, quarter: Math.ceil(month / MONTHS_PER_QUARTER) };
}

/** `2026-4` from the address; null for anything else (SALES_RECORD_SCHEMA's years and quarters). */
export function parseQuarter(value: string | string[] | undefined): Quarter | null {
  const match = /^(\d{4})-([1-4])$/.exec(first(value) ?? '');
  if (!match) return null;
  const year = Number(match[1]);
  return year >= 2000 && year <= 2100 ? { year, quarter: Number(match[2]) } : null;
}

export const quarterParam = ({ year, quarter }: Quarter) => `${year}-${quarter}`;

export function salesRecordHref(quarter: Quarter): string {
  return `${SALES_RECORD_CSV_PATH}?${new URLSearchParams({ quarter: quarterParam(quarter) }).toString()}`;
}

/** The quarter picker's choices: this quarter, then the ones before it. */
export function recentQuarters(current: Quarter, count: number): Quarter[] {
  return Array.from({ length: count }, (_, back) => {
    const index = current.year * QUARTERS + (current.quarter - 1) - back;
    return { year: Math.floor(index / QUARTERS), quarter: (index % QUARTERS) + 1 };
  });
}

/** A sales record as `salesRecord` of `@openeduro/app` gives it. */
export interface SalesRecordView {
  year: number;
  quarter: number;
  timeZone: string;
  currencies: {
    currency: string;
    days: { date: string; amount: number; total: number }[];
    total: number;
  }[];
}

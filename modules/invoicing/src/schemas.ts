import {
  CITY_MAX_LENGTH,
  CITY_MIN_LENGTH,
  POSTAL_CODE,
  SELLER_NAME_MAX_LENGTH,
  SELLER_NAME_MIN_LENGTH,
  STREET_MAX_LENGTH,
  STREET_MIN_LENGTH,
  isNip,
  normalizeNip,
} from '@openeduro/organization/rules';
import { z } from 'zod';
import {
  BUYER_COUNTRIES,
  EXEMPTION_BASES,
  FAKTUROWNIA_PREFIX,
  PROVIDER_KEY,
  VAT_PERCENT_MAX,
  VAT_PERCENT_SCALE,
  VAT_RATE_CODE,
  VAT_RATE_CODE_MAX_LENGTH,
  WFIRMA_COMPANY_ID,
} from './rules';

/** A key, or empty to keep the saved one (the screen never shows saved keys). */
const secret = z
  .string()
  .trim()
  .refine((value) => value === '' || PROVIDER_KEY.test(value), 'invalid');

/**
 * The settings' "Połącz serwis do faktur" (ADR 0033): the service and its account's keys. Keys are checked with the
 * service before they are sealed and saved.
 */
export const CONNECTION_SCHEMA = z.discriminatedUnion('provider', [
  z.object({
    provider: z.literal('fakturownia'),
    prefix: z.string().trim().toLowerCase().regex(FAKTUROWNIA_PREFIX),
    apiToken: secret,
  }),
  z.object({
    provider: z.literal('infakt'),
    apiKey: secret,
    /** inFakt's sandbox (`api.sandbox-infakt.pl`), for trying the connection out. */
    sandbox: z.boolean().default(false),
  }),
  z.object({
    provider: z.literal('wfirma'),
    companyId: z.string().trim().regex(WFIRMA_COMPANY_ID),
    accessKey: secret,
    secretKey: secret,
    /** The integrator application's key: entered by the owner or an admin too (developer's decision). */
    appKey: secret,
  }),
]);
export type ConnectionInput = z.input<typeof CONNECTION_SCHEMA>;

const rateCode = z.string().trim().toLowerCase().max(VAT_RATE_CODE_MAX_LENGTH).regex(VAT_RATE_CODE);

/** The default VAT rate of the platform's sales, and the exemption basis of a VAT-exempt seller. */
export const INVOICING_SETTINGS_SCHEMA = z.object({
  defaultRate: rateCode,
  exemptionBasis: z.enum(EXEMPTION_BASES).nullable(),
});
export type InvoicingSettingsInput = z.input<typeof INVOICING_SETTINGS_SCHEMA>;

/** A custom VAT rate: its code and a percent from 0 to 100, to two decimals. */
export const VAT_RATE_SCHEMA = z.object({
  code: rateCode,
  percent: z
    .number()
    .min(0)
    .max(VAT_PERCENT_MAX)
    .refine((percent) => Number.isInteger(Number((percent * VAT_PERCENT_SCALE).toFixed(6))), {
      message: 'too-precise',
    }),
});
export type VatRateInput = z.input<typeof VAT_RATE_SCHEMA>;

const NAME = z.string().trim().min(SELLER_NAME_MIN_LENGTH).max(SELLER_NAME_MAX_LENGTH);
const ADDRESS = {
  street: z.string().trim().min(STREET_MIN_LENGTH).max(STREET_MAX_LENGTH),
  postalCode: z.string().trim().regex(POSTAL_CODE),
  city: z.string().trim().min(CITY_MIN_LENGTH).max(CITY_MAX_LENGTH),
  country: z.enum(BUYER_COUNTRIES).default('PL'),
};

/** The fields a person who wants an invoice fills in. */
const PERSON_FIELDS = ['name', 'street', 'postalCode', 'city'] as const;

/**
 * The checkout's "Dane do faktury" (ADR 0033): a company with its NIP and address, or a person, who gets an invoice
 * only when asking for one (with a name and an address). Kept per order by `saveOrderBilling`.
 */
export const BILLING_SCHEMA = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('company'),
    name: NAME,
    taxId: z.string().refine(isNip, 'invalid-nip').transform(normalizeNip),
    ...ADDRESS,
  }),
  z
    .object({
      kind: z.literal('person'),
      wantsInvoice: z.boolean(),
      name: NAME.optional(),
      street: ADDRESS.street.optional(),
      postalCode: ADDRESS.postalCode.optional(),
      city: ADDRESS.city.optional(),
      country: ADDRESS.country.optional(),
    })
    .superRefine((person, context) => {
      if (!person.wantsInvoice) return;
      for (const field of PERSON_FIELDS) {
        if (!person[field])
          context.addIssue({ code: 'custom', path: [field], message: 'required' });
      }
    })
    .transform((person) =>
      person.wantsInvoice
        ? { ...person, country: person.country ?? ('PL' as const) }
        : { kind: person.kind, wantsInvoice: false as const },
    ),
]);
export type BillingInput = z.input<typeof BILLING_SCHEMA>;
export type Billing = z.output<typeof BILLING_SCHEMA>;

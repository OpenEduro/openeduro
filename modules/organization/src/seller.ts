import type { TenantContext } from '@openeduro/platform';
import { z } from 'zod';
import { OrganizationSeller } from './entity';
import {
  CITY_MAX_LENGTH,
  CITY_MIN_LENGTH,
  POSTAL_CODE,
  SELLER_KINDS,
  SELLER_NAME_MAX_LENGTH,
  SELLER_NAME_MIN_LENGTH,
  STREET_MAX_LENGTH,
  STREET_MIN_LENGTH,
  VAT_STATUSES,
  isNip,
  normalizeNip,
  type SellerKind,
  type VatStatus,
} from './rules';

const NAME = z.string().trim().min(SELLER_NAME_MIN_LENGTH).max(SELLER_NAME_MAX_LENGTH);
const ADDRESS = {
  street: z.string().trim().min(STREET_MIN_LENGTH).max(STREET_MAX_LENGTH),
  postalCode: z.string().trim().regex(POSTAL_CODE),
  city: z.string().trim().min(CITY_MIN_LENGTH).max(CITY_MAX_LENGTH),
};

const business = <K extends 'sole_trader' | 'company'>(kind: K) =>
  z.object({
    kind: z.literal(kind),
    name: NAME,
    taxId: z.string().refine(isNip, 'Invalid NIP').transform(normalizeNip),
    vatStatus: z.enum(VAT_STATUSES),
    ...ADDRESS,
  });

/**
 * Step "Dane do faktur" (ADR 0014). A private person sells as unregistered activity: no NIP (no PESEL either, which
 * a receipt does not need) and always exempt from VAT.
 */
export const SELLER_SCHEMA = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('private'), name: NAME, ...ADDRESS }),
  business('sole_trader'),
  business('company'),
]);

export type SellerInput = z.input<typeof SELLER_SCHEMA>;

export interface Seller {
  kind: SellerKind;
  name: string;
  taxId: string | null;
  vatStatus: VatStatus;
  street: string;
  postalCode: string;
  city: string;
}

const MERGE = ['kind', 'name', 'taxId', 'vatStatus', 'street', 'postalCode', 'city'] as const;

export async function saveSeller(context: TenantContext, input: SellerInput): Promise<void> {
  const seller = SELLER_SCHEMA.parse(input);
  const tax =
    seller.kind === 'private'
      ? { taxId: null, vatStatus: 'exempt' as const }
      : { taxId: seller.taxId, vatStatus: seller.vatStatus };
  await context.em.upsert(
    OrganizationSeller,
    {
      tenantId: context.tenantId,
      kind: seller.kind,
      name: seller.name,
      ...tax,
      street: seller.street,
      postalCode: seller.postalCode,
      city: seller.city,
    },
    { onConflictFields: ['tenantId'], onConflictMergeFields: [...MERGE] },
  );
}

/** The seller for invoices and receipts, or null until the step is saved. Other modules read it through here. */
export async function getSeller(context: TenantContext): Promise<Seller | null> {
  const row = await context.em.findOne(OrganizationSeller, { tenantId: context.tenantId });
  if (!row) return null;
  const kind = SELLER_KINDS.find((item) => item === row.kind);
  const vatStatus = VAT_STATUSES.find((item) => item === row.vatStatus);
  // Rows are only written through SELLER_SCHEMA; anything else is not a usable seller.
  if (!kind || !vatStatus) return null;
  return {
    kind,
    name: row.name,
    taxId: row.taxId ?? null,
    vatStatus,
    street: row.street,
    postalCode: row.postalCode,
    city: row.city,
  };
}

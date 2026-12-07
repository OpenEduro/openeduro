import { z } from 'zod';
import { EXEMPTION_BASES } from './rules';

/**
 * What a document states, kept with it (`InvoicingDocument.content`): read back with these schemas, as the column is
 * JSON. A retry sends the same document; only the service and the VAT of a document never sent follow the settings.
 */
const BUYER = z.object({
  kind: z.enum(['company', 'person']),
  name: z.string(),
  taxId: z.string().nullable(),
  street: z.string(),
  postalCode: z.string(),
  city: z.string(),
  country: z.literal('PL'),
  email: z.string(),
});

export const VAT = z.object({
  code: z.string(),
  percentBasisPoints: z.number().int().nullable(),
  exemption: z.enum(EXEMPTION_BASES).nullable(),
});

/** An invoice or a bill: the order's lines, the sell date, and whether the seller is VAT-exempt. */
export const INVOICE_CONTENT = z.object({
  buyer: BUYER,
  sellDate: z.string(),
  lines: z.array(z.object({ title: z.string(), gross: z.number().int() })),
  vatExempt: z.boolean(),
  /** The VAT it was sent with; its corrections keep it. */
  vat: VAT.nullable(),
});
export type InvoiceContent = z.infer<typeof INVOICE_CONTENT>;

/** A correction: the invoice's paid lines before and after it, and the day of the refund's correction. */
export const CORRECTION_CONTENT = z.object({
  buyer: BUYER,
  date: z.string(),
  lines: z.array(
    z.object({ title: z.string(), before: z.number().int(), after: z.number().int() }),
  ),
});
export type CorrectionContent = z.infer<typeof CORRECTION_CONTENT>;

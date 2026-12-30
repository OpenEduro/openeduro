import type { TenantContext } from '@openeduro/platform';
import { z } from 'zod';
import { LegalLinks } from './entity';
import { NO_LEGAL_ADDRESSES, legalAddressProblem, type LegalAddresses } from './rules';

const ADDRESS = z
  .string()
  .trim()
  .refine((address) => legalAddressProblem(address) === null, 'An https:// address or a page path')
  .transform((address) => address || null)
  .nullable();
const LINKS_SCHEMA = z.object({ terms: ADDRESS, privacy: ADDRESS });

/** The platform's legal links; none until the creator sets them. */
export async function getLegalLinks({ em, tenantId }: TenantContext): Promise<LegalAddresses> {
  const row = await em.findOne(LegalLinks, { tenantId });
  return row ? { terms: row.terms ?? null, privacy: row.privacy ?? null } : NO_LEGAL_ADDRESSES;
}

/** Saves both links; an empty address removes one. The caller checks that a path is a published page. */
export async function saveLegalLinks(
  { em, tenantId }: TenantContext,
  input: z.input<typeof LINKS_SCHEMA>,
): Promise<void> {
  const links = LINKS_SCHEMA.parse(input);
  await em.upsert(
    LegalLinks,
    { tenantId, ...links },
    { onConflictFields: ['tenantId'], onConflictMergeFields: ['terms', 'privacy'] },
  );
}

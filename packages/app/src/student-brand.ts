import type { StudentBrandParts } from '@openeduro/email';
import { getProfile, getSeller } from '@openeduro/organization';
import { DEFAULT_BRAND_COLOR } from '@openeduro/organization/rules';
import type { TenantContext } from '@openeduro/platform';

/**
 * A platform's brand in its students' emails (ADR 0036): the brand colour of 1.6b, or the default accent, and the
 * seller's name and address for the footer, or none when the creator has not given them.
 */
export async function studentBrand(context: TenantContext): Promise<StudentBrandParts> {
  const profile = await getProfile(context);
  const seller = await getSeller(context);
  return {
    color: profile.brandColor ?? DEFAULT_BRAND_COLOR,
    seller: seller
      ? {
          name: seller.name,
          street: seller.street,
          postalCode: seller.postalCode,
          city: seller.city,
        }
      : null,
  };
}

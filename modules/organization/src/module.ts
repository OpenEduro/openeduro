import { defineModule } from '@openeduro/platform';
import { OrganizationProfile, OrganizationSeller } from './entity';
import { Migration20261203100000OrganizationProfile } from './migrations/Migration20261203100000OrganizationProfile';
import { Migration20261203120000OrganizationBrandAndSeller } from './migrations/Migration20261203120000OrganizationBrandAndSeller';

/** A platform's settings from onboarding (ADR 0014). */
export const organizationModule = defineModule({
  id: 'organization',
  version: '1.0.0',
  entities: [OrganizationProfile, OrganizationSeller],
  migrations: [
    {
      name: 'Migration20261203100000OrganizationProfile',
      class: Migration20261203100000OrganizationProfile,
    },
    {
      name: 'Migration20261203120000OrganizationBrandAndSeller',
      class: Migration20261203120000OrganizationBrandAndSeller,
    },
  ],
});

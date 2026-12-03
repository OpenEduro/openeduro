import { defineModule } from '@openeduro/platform';
import { OrganizationProfile } from './entity';
import { Migration20261203100000OrganizationProfile } from './migrations/Migration20261203100000OrganizationProfile';

/** A platform's settings from onboarding (ADR 0014). */
export const organizationModule = defineModule({
  id: 'organization',
  version: '1.0.0',
  entities: [OrganizationProfile],
  migrations: [
    {
      name: 'Migration20261203100000OrganizationProfile',
      class: Migration20261203100000OrganizationProfile,
    },
  ],
});

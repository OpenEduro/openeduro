import { defineModule } from '@openeduro/platform';
import { OrganizationProfile, OrganizationSeller } from './entity';
import { Migration20261203100000OrganizationProfile } from './migrations/Migration20261203100000OrganizationProfile';
import { deletionCancelled, deletionDue, deletionScheduled } from './events';
import { Migration20261203120000OrganizationBrandAndSeller } from './migrations/Migration20261203120000OrganizationBrandAndSeller';
import { Migration20261203130000OrganizationDeletion } from './migrations/Migration20261203130000OrganizationDeletion';
import { Migration20261204000000OrganizationOrmNames } from './migrations/Migration20261204000000OrganizationOrmNames';
import { Migration20261204092517OrganizationLogo } from './migrations/Migration20261204092517OrganizationLogo';
import { Migration20261230180000OrganizationCatalogue } from './migrations/Migration20261230180000OrganizationCatalogue';

/** A platform's settings from onboarding (ADR 0014). */
export const organizationModule = defineModule({
  id: 'organization',
  version: '1.0.0',
  dependsOn: ['files'],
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
    {
      name: 'Migration20261203130000OrganizationDeletion',
      class: Migration20261203130000OrganizationDeletion,
    },
    {
      name: 'Migration20261204000000OrganizationOrmNames',
      class: Migration20261204000000OrganizationOrmNames,
    },
    {
      name: 'Migration20261204092517OrganizationLogo',
      class: Migration20261204092517OrganizationLogo,
    },
    {
      name: 'Migration20261230180000OrganizationCatalogue',
      class: Migration20261230180000OrganizationCatalogue,
    },
  ],
  emits: [deletionScheduled, deletionDue, deletionCancelled],
});

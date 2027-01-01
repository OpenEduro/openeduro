import { defineModule } from '@openeduro/platform';
import {
  CatalogView,
  Product,
  ProductAccess,
  ProductBundleItem,
  ProductFile,
  ProductFreeClaim,
} from './entity';
import { productAccessGranted } from './events';
import { Migration20261207094326ProductInit } from './migrations/Migration20261207094326ProductInit';
import { Migration20261214220812ProductWorkspace } from './migrations/Migration20261214220812ProductWorkspace';
import { Migration20270101192228ProductMeetings } from './migrations/Migration20270101192228ProductMeetings';

/**
 * Products (PLAN 3): downloadable files, bundles and 1:1 meetings (ADR 0058), sold or given for free (lead
 * magnets with double opt-in), and users' access to them. Courses and files are read through their modules' public
 * functions. Parents first: a platform's deletion removes children first.
 */
export const productsModule = defineModule({
  id: 'products',
  version: '1.0.0',
  dependsOn: ['courses', 'files'],
  entities: [Product, ProductFile, ProductBundleItem, ProductAccess, ProductFreeClaim, CatalogView],
  migrations: [
    { name: 'Migration20261207094326ProductInit', class: Migration20261207094326ProductInit },
    {
      name: 'Migration20261214220812ProductWorkspace',
      class: Migration20261214220812ProductWorkspace,
    },
    {
      name: 'Migration20270101192228ProductMeetings',
      class: Migration20270101192228ProductMeetings,
    },
  ],
  emits: [productAccessGranted],
  listens: [],
});

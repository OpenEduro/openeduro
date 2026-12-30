import { defineModule } from '@openeduro/platform';
import { Page, PageImage, PageTheme, PageVersion } from './entity';
import { Migration20261204110514PageInit } from './migrations/Migration20261204110514PageInit';
import { Migration20261230131631PageTheme } from './migrations/Migration20261230131631PageTheme';
import { Migration20261230170000ProductsAddress } from './migrations/Migration20261230170000ProductsAddress';
import { Migration20261230190000PageItem } from './migrations/Migration20261230190000PageItem';
import { searchPages } from './pages';

/**
 * Pages built with the page builder (PLAN 4, ADR 0027): drafts, published versions, the images they show and the platform's theme. Parents
 * first: a platform's deletion removes children first.
 */
export const pagesModule = defineModule({
  id: 'pages',
  version: '1.0.0',
  dependsOn: ['files'],
  entities: [Page, PageVersion, PageImage, PageTheme],
  migrations: [
    { name: 'Migration20261204110514PageInit', class: Migration20261204110514PageInit },
    { name: 'Migration20261230131631PageTheme', class: Migration20261230131631PageTheme },
    {
      name: 'Migration20261230170000ProductsAddress',
      class: Migration20261230170000ProductsAddress,
    },
    { name: 'Migration20261230190000PageItem', class: Migration20261230190000PageItem },
  ],
  search: searchPages,
});

import { defineModule } from '@openeduro/platform';
import { MessageOverride } from './entity';
import { Migration20261202200000I18nOverrides } from './migrations/Migration20261202200000I18nOverrides';

/** Interface text overrides per tenant (ADR 0011). */
export const i18nModule = defineModule({
  id: 'i18n',
  version: '1.0.0',
  entities: [MessageOverride],
  migrations: [
    { name: 'Migration20261202200000I18nOverrides', class: Migration20261202200000I18nOverrides },
  ],
});

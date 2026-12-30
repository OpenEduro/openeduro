import { defineModule } from '@openeduro/platform';
import { Consent, LegalLinks } from './entity';
import { Migration20261230150741ConsentsInit } from './migrations/Migration20261230150741ConsentsInit';

/** The creator's legal links and what buyers and students agreed to (PLAN 3, ADR 0042). */
export const consentsModule = defineModule({
  id: 'consents',
  version: '1.0.0',
  entities: [LegalLinks, Consent],
  migrations: [
    { name: 'Migration20261230150741ConsentsInit', class: Migration20261230150741ConsentsInit },
  ],
});

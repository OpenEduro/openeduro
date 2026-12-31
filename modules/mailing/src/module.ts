import { defineModule, on, type ModuleDefinition } from '@openeduro/platform';
import { queueEveryone } from './contacts';
import { MailingConnection, MailingContact } from './entity';
import { mailingConnected, syncDue, tagsRead } from './events';

import { Migration20261231075323MailingInit } from './migrations/Migration20261231075323MailingInit';
import { Migration20261231114338ContactFields } from './migrations/Migration20261231114338ContactFields';
import type { MailingDeps, MailingServices } from './services';
import { sendChanges } from './sync';

/**
 * The creator's mailing service (PLAN 4b, ADR 0049): MailerLite or ActiveCampaign, told who agreed to news and offers,
 * and asked for tags. `deps` and `services` are created on first use, so processes that only read the module list need
 * neither.
 */
export function mailingModule({
  deps,
  services,
}: {
  deps: () => MailingDeps;
  services: () => Promise<MailingServices>;
}): ModuleDefinition {
  return defineModule({
    id: 'mailing',
    version: '1.0.0',
    entities: [MailingConnection, MailingContact],
    migrations: [
      { name: 'Migration20261231075323MailingInit', class: Migration20261231075323MailingInit },
      {
        name: 'Migration20261231114338ContactFields',
        class: Migration20261231114338ContactFields,
      },
    ],
    emits: [mailingConnected, syncDue, tagsRead],
    listens: [
      on(mailingConnected, 'job', async ({ connectionId }, context) =>
        queueEveryone(context, await services(), connectionId),
      ),
      on(syncDue, 'job', async ({ connectionId }, context) =>
        sendChanges(context, deps(), await services(), connectionId),
      ),
    ],
  });
}

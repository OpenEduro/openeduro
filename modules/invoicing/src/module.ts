import { defineModule, on, type EventBus, type ModuleDefinition } from '@openeduro/platform';
import {
  InvoicingBuyer,
  InvoicingConnection,
  InvoicingDocument,
  InvoicingSettings,
  InvoicingVatRate,
} from './entity';
import { documentQueued } from './events';
import { processDocument } from './jobs';
import en from './messages/en.json' with { type: 'json' };
import { Migration20261207140555InvoicingInit } from './migrations/Migration20261207140555InvoicingInit';
import { Migration20261207211849DocumentInFlight } from './migrations/Migration20261207211849DocumentInFlight';
import { Migration20261207212408DocumentAccount } from './migrations/Migration20261207212408DocumentAccount';
import pl from './messages/pl.json' with { type: 'json' };
import type { InvoicingDeps } from './settings';

/**
 * Invoicing (PLAN 3, ADR 0033): documents for paid orders are issued by the invoicing service the creator connects
 * (Fakturownia, inFakt or wFirma), which numbers them, renders the PDF, e-mails the buyer and handles KSeF. Without a
 * connected service nothing is issued. The seller comes from the organization module and the orders from payments,
 * both through their public functions in `@openeduro/app`: this module never reads their tables. `deps` and `events`
 * are created on first use, so processes that only read the module list need neither.
 */
export function invoicingModule({
  deps,
  events,
}: {
  deps: () => InvoicingDeps;
  /** The event bus, for the document jobs that queue their next step. */
  events: () => Promise<EventBus>;
}): ModuleDefinition {
  return defineModule({
    id: 'invoicing',
    version: '1.0.0',
    // The buyer's NIP and address follow the seller's rules (`@openeduro/organization/rules`).
    dependsOn: ['organization'],
    entities: [
      InvoicingConnection,
      InvoicingSettings,
      InvoicingVatRate,
      InvoicingBuyer,
      InvoicingDocument,
    ],
    migrations: [
      { name: 'Migration20261207140555InvoicingInit', class: Migration20261207140555InvoicingInit },
      {
        name: 'Migration20261207211849DocumentInFlight',
        class: Migration20261207211849DocumentInFlight,
      },
      {
        name: 'Migration20261207212408DocumentAccount',
        class: Migration20261207212408DocumentAccount,
      },
    ],
    emits: [documentQueued],
    listens: [
      // Each step counts its own tries and queues the next one; pg-boss's retries only cover crashes. The step's
      // writes commit in transactions of their own (`processDocument`): this job's transaction is left untouched.
      on(documentQueued, 'job', async ({ documentId }, context) =>
        processDocument(context, deps(), await events(), documentId),
      ),
    ],
    messages: { pl, en },
  });
}

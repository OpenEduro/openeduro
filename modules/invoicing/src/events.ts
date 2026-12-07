import { defineEvent } from '@openeduro/platform';
import { z } from 'zod';

/**
 * A document has work at its service: to be created, its task polled, or it e-mailed to the buyer (ADR 0033). The
 * module's own job does that step and queues the next one (`startAfter`), so tries are counted in the same
 * transaction and never lost with a rolled-back attempt.
 */
export const documentQueued = defineEvent(
  'invoicing.document-queued',
  z.object({ documentId: z.uuid() }),
);

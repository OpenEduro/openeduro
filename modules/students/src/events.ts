import { defineEvent } from '@openeduro/platform';
import { z } from 'zod';

/** An import has rows waiting: the app's job handles a batch and queues the next. The id only (ADR 0010). */
export const studentImportQueued = defineEvent(
  'students.import-queued',
  z.object({ importId: z.uuid() }),
);

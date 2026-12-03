import { defineEvent } from '@openeduro/platform';
import { z } from 'zod';

/**
 * The platform's deletion was scheduled (ADR 0015). Emitted with `startAfter` set to the due time; the listener
 * checks that the deletion is still due before deleting anything. Ids only: the tenant travels with the job.
 */
export const deletionScheduled = defineEvent('organization.deletion-scheduled', z.object({}));

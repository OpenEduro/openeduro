import { defineEvent } from '@openeduro/platform';
import { z } from 'zod';

// The platform's deletion (ADR 0015, events per ADR 0017). No payload: the tenant travels with the job, and the
// listeners read the deletion's current state from the profile.

/** The owner asked to delete the platform; emitted at once. */
export const deletionScheduled = defineEvent('organization.deletion-scheduled', z.object({}));

/**
 * The deletion's time has come: emitted together with `deletionScheduled`, with `startAfter` set to the due time.
 * The listener checks that the deletion is still due before deleting anything.
 */
export const deletionDue = defineEvent('organization.deletion-due', z.object({}));

/** The owner took the deletion back; emitted at once. */
export const deletionCancelled = defineEvent('organization.deletion-cancelled', z.object({}));

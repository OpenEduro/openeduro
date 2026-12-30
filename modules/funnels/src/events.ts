import { defineEvent } from '@openeduro/platform';
import { z } from 'zod';

/** A person's step may be over: queued for when it is due. `step` is the run's count of steps, not its place. */
export const runDue = defineEvent(
  'funnels.run-due',
  z.object({ runId: z.uuid(), step: z.int().min(1) }),
);

/** A paused funnel goes on: everybody in it is looked at again. */
export const funnelResumed = defineEvent('funnels.resumed', z.object({ funnelId: z.uuid() }));

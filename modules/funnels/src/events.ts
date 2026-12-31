import { defineEvent } from '@openeduro/platform';
import { z } from 'zod';

/** A job starts by the database's clock and the time is checked by the worker's. */
export const CLOCK_TOLERANCE_MS = 5 * 60_000;

/** A person's step may be over: queued for when it is due. `step` is the run's count of steps, not its place. */
export const runDue = defineEvent(
  'funnels.run-due',
  z.object({ runId: z.uuid(), step: z.int().min(1) }),
);

/** A notice is to be emailed to its person (ADR 0054); the app sends it. */
export const noticeEmailDue = defineEvent(
  'funnels.notice-email-due',
  z.object({ noticeId: z.uuid() }),
);

/** The team is to be told what waits for them (ADR 0054); the app sends it. */
export const alertsDue = defineEvent('funnels.alerts-due', z.object({}));

/** A paused funnel goes on: everybody in it is looked at again. */
export const funnelResumed = defineEvent('funnels.resumed', z.object({ funnelId: z.uuid() }));

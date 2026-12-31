import { defineEvent } from '@openeduro/platform';
import { z } from 'zod';

/**
 * A person gave or withdrew their marketing consent (ADR 0049). Whoever listens reads what holds now: one given with an
 * order counts only once the order is paid.
 */
export const marketingChanged = defineEvent(
  'consents.marketing-changed',
  z.object({ userId: z.uuid() }),
);

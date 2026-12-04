import { defineEvent } from '@openeduro/platform';
import { z } from 'zod';

/**
 * A student was added to a course; `welcome` asks for the welcome email, which the app sends. Ids and flags only,
 * never personal data (ADR 0010).
 */
export const studentEnrolled = defineEvent(
  'enrolments.student-enrolled',
  z.object({ enrolmentId: z.uuid(), welcome: z.boolean() }),
);

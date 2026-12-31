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

/** A student completed a lesson, by watching or with the button; told once per completion (ADR 0053). */
export const lessonCompleted = defineEvent(
  'enrolments.lesson-completed',
  z.object({ enrolmentId: z.uuid(), lessonId: z.uuid() }),
);

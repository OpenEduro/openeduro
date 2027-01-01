import { defineEvent } from '@openeduro/platform';
import { z } from 'zod';

const submission = z.object({ submissionId: z.uuid() });

/** A student handed in work, which now waits for a grade. */
export const submissionSent = defineEvent('assignments.submission-sent', submission);

/** A person graded the work; the app tells the student. */
export const submissionGraded = defineEvent('assignments.submission-graded', submission);

/** A file may have been left half sent: queued when its sending starts, for a day later. */
export const uploadStale = defineEvent(
  'assignments.upload-stale',
  submission.extend({ fileId: z.uuid() }),
);

/** The team is to be told about new work; the app sends the email. */
export const workAlertsDue = defineEvent('assignments.work-alerts-due', z.object({}));

import { defineEvent } from '@openeduro/platform';
import { z } from 'zod';

const certificate = z.object({ certificateId: z.uuid() });

/** A certificate was issued; the app tells the student. */
export const certificateIssued = defineEvent('certificates.issued', certificate);

/** A certificate was revoked; the app tells the student. */
export const certificateRevoked = defineEvent('certificates.revoked', certificate);

/** The creator asked for the certificate of a student who completed the course before (D2); the app issues it. */
export const certificateDue = defineEvent(
  'certificates.due',
  z.object({ courseId: z.uuid(), userId: z.uuid() }),
);

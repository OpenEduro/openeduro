import { defineEvent } from '@openeduro/platform';
import { z } from 'zod';

const attempt = z.object({ attemptId: z.uuid() });

/** The time of an attempt is over: what the student answered is sent for them. Queued when the attempt starts. */
export const attemptTimeUp = defineEvent('quizzes.attempt-time-up', attempt);

/** Sent answers wait for a grade (ADR 0056); the app tells the team. */
export const attemptWaiting = defineEvent('quizzes.attempt-waiting', attempt);

/** A person graded the open answers of an attempt; the app tells the student. */
export const attemptGraded = defineEvent('quizzes.attempt-graded', attempt);

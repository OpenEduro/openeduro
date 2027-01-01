'use server';

import { sendAttempt, startAttempt } from '@openeduro/quizzes';
import { z } from 'zod';
import {
  QUIZ_ANSWERS_SCHEMA,
  UNEXPECTED,
  forQuizLearner,
  saveQuizAnswers,
  type QuizActionResult,
} from '../../../../../../../lib/quiz-learner';

// The quiz's actions in the student area (ADR 0055); who asks is checked in `lib/quiz-learner.ts`.

const START = z.object({ courseId: z.uuid(), lessonId: z.uuid() });

/** "Rozpocznij quiz" and "Spróbuj ponownie". */
export async function startQuizAction(input: unknown): Promise<QuizActionResult> {
  const parsed = START.safeParse(input);
  if (!parsed.success) return UNEXPECTED;
  return forQuizLearner((context, learner, events) =>
    startAttempt(context, events, {
      ...parsed.data,
      userId: learner.user.id,
      timeZone: learner.area.timeZone,
    }),
  );
}

/** The answers changed since the last save, saved while the student works. */
export async function saveQuizAnswersAction(input: unknown): Promise<QuizActionResult> {
  return saveQuizAnswers(input);
}

/** "Wyślij odpowiedzi", also when the time is over. */
export async function sendQuizAction(input: unknown): Promise<QuizActionResult> {
  const parsed = QUIZ_ANSWERS_SCHEMA.safeParse(input);
  if (!parsed.success) return UNEXPECTED;
  return forQuizLearner((context, learner, events) =>
    sendAttempt(context, events, {
      ...parsed.data,
      userId: learner.user.id,
      timeZone: learner.area.timeZone,
    }),
  );
}

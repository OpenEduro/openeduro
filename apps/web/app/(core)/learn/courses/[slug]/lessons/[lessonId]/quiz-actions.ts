'use server';

import { withTenant } from '@openeduro/db';
import type { EventBus, TenantContext } from '@openeduro/platform';
import { saveAnswers, sendAttempt, startAttempt } from '@openeduro/quizzes';
import { z } from 'zod';
import { getBus } from '../../../../../../../lib/bus';
import { getOrm } from '../../../../../../../lib/db';
import { currentLearner, type Learner } from '../../../../../../../lib/learning';
import { quizRefusal, type QuizRefusal } from '../../../../../../../lib/quiz-forms';

// The quiz's actions in the student area (ADR 0055). Who asks comes from the session; the quizzes module checks that
// the attempt is theirs and that the lesson may be opened. The team's previews have no attempts.

const START = z.object({ courseId: z.uuid(), lessonId: z.uuid() });
/** The module checks the answers themselves. */
const ANSWERS = z.object({ attemptId: z.uuid(), answers: z.record(z.string(), z.unknown()) });

export type QuizActionResult = { ok: true } | { ok: false; refusal: QuizRefusal; items: string[] };

const UNEXPECTED = {
  ok: false as const,
  refusal: 'unexpected' as const,
  items: [],
} satisfies QuizActionResult;

async function forLearner(
  work: (context: TenantContext, learner: Learner, events: EventBus) => Promise<void>,
): Promise<QuizActionResult> {
  const learner = await currentLearner();
  if (!learner || learner.preview) return { ...UNEXPECTED, refusal: 'not-available' };
  const events = await getBus();
  const tenantId = learner.area.platform.id;
  try {
    await withTenant(await getOrm(), tenantId, (em) => work({ em, tenantId }, learner, events));
    return { ok: true };
  } catch (error) {
    const refused = quizRefusal(error);
    if (refused.refusal === 'unexpected') {
      console.error('A quiz action failed:', error instanceof Error ? error.name : 'unknown');
    }
    return { ok: false, ...refused };
  }
}

/** "Rozpocznij quiz" and "Spróbuj ponownie". */
export async function startQuizAction(input: unknown): Promise<QuizActionResult> {
  const parsed = START.safeParse(input);
  if (!parsed.success) return UNEXPECTED;
  return forLearner((context, learner, events) =>
    startAttempt(context, events, {
      ...parsed.data,
      userId: learner.user.id,
      timeZone: learner.area.timeZone,
    }),
  );
}

/** The answers changed since the last save, saved while the student works. */
export async function saveQuizAnswersAction(input: unknown): Promise<QuizActionResult> {
  const parsed = ANSWERS.safeParse(input);
  if (!parsed.success) return UNEXPECTED;
  return forLearner((context, learner) =>
    saveAnswers(context, {
      ...parsed.data,
      userId: learner.user.id,
      timeZone: learner.area.timeZone,
    }),
  );
}

/** "Wyślij odpowiedzi", also when the time is over. */
export async function sendQuizAction(input: unknown): Promise<QuizActionResult> {
  const parsed = ANSWERS.safeParse(input);
  if (!parsed.success) return UNEXPECTED;
  return forLearner((context, learner, events) =>
    sendAttempt(context, events, {
      ...parsed.data,
      userId: learner.user.id,
      timeZone: learner.area.timeZone,
    }),
  );
}

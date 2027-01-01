import { withTenant } from '@openeduro/db';
import type { EventBus, TenantContext } from '@openeduro/platform';
import { saveAnswers } from '@openeduro/quizzes';
import { z } from 'zod';
import { getBus } from './bus';
import { getOrm } from './db';
import { currentLearner, type Learner } from './learning';
import { quizRefusal, type QuizRefusal } from './quiz-forms';

// A student's work on a quiz (ADR 0055), from the quiz's server actions or, when the page is left, from the route
// handler `/learn/api/quiz-answers`. Who asks comes from the session; the quizzes module checks that the attempt is
// theirs and that the lesson may be opened. The team's previews have no attempts.

/** The module checks the answers themselves. */
export const QUIZ_ANSWERS_SCHEMA = z.object({
  attemptId: z.uuid(),
  answers: z.record(z.string(), z.unknown()),
});

export type QuizActionResult = { ok: true } | { ok: false; refusal: QuizRefusal; items: string[] };

export const UNEXPECTED = {
  ok: false as const,
  refusal: 'unexpected' as const,
  items: [],
} satisfies QuizActionResult;

export async function forQuizLearner(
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

/** The answers changed since the last save. */
export async function saveQuizAnswers(input: unknown): Promise<QuizActionResult> {
  const parsed = QUIZ_ANSWERS_SCHEMA.safeParse(input);
  if (!parsed.success) return UNEXPECTED;
  return forQuizLearner((context, learner) =>
    saveAnswers(context, {
      ...parsed.data,
      userId: learner.user.id,
      timeZone: learner.area.timeZone,
    }),
  );
}

import { leaveBody } from '../../../../../lib/leave-request';
import { saveQuizAnswers } from '../../../../../lib/quiz-learner';

/** Room for a whole quiz of the longest open answers; usually it is the last one only. */
const MAX_BODY_BYTES = 512 * 1024;

/**
 * The last answers of a student who leaves a quiz before they were saved (ADR 0055), sent like the player's last report
 * (`/learn/api/watch`). The same checks as the quiz's action (`saveQuizAnswers`): the session on this address, and the
 * student's own open attempt.
 */
export async function POST(request: Request): Promise<Response> {
  const sent = await leaveBody(request, MAX_BODY_BYTES);
  if ('refused' in sent) return sent.refused;
  const { ok } = await saveQuizAnswers(sent.body);
  return new Response(null, { status: ok ? 204 : 422 });
}

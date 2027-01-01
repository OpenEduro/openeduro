import { leaveBody } from '../../../../../lib/leave-request';
import { reportWatch } from '../../../../../lib/watch-report';

/** A report is a few numbers and two ids; anything far larger is not one. */
const MAX_BODY_BYTES = 1024;

/**
 * The player's last report when the student leaves the lesson (ADR 0029): sent with `navigator.sendBeacon`, which
 * the browser delivers after the page is gone, where a server action's request would be cancelled. The same checks as
 * the lesson's action (`reportWatch`): the session on this address, the lesson's course and video, the video's length
 * from the video module. Under `/learn`, which the platform's pages never take (ADR 0027).
 */
export async function POST(request: Request): Promise<Response> {
  const sent = await leaveBody(request, MAX_BODY_BYTES);
  if ('refused' in sent) return sent.refused;
  const result = await reportWatch(sent.body);
  return new Response(null, { status: result ? 204 : 422 });
}

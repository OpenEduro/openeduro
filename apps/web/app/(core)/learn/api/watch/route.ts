import { reportWatch } from '../../../../../lib/watch-report';

/** A report is a few numbers and two ids; anything far larger is not one. */
const MAX_BODY_BYTES = 1024;

/** Whether the request comes from a page of this address: the browser names its origin on every POST. */
function sameOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  const host = request.headers.get('host');
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/**
 * The player's last report when the student leaves the lesson (ADR 0029): sent with `navigator.sendBeacon`, which
 * the browser delivers after the page is gone, where a server action's request would be cancelled. The same checks as
 * the lesson's action (`reportWatch`): the session on this address, the lesson's course and video, the video's length
 * from the video module. Under `/learn`, which the platform's pages never take (ADR 0027).
 */
export async function POST(request: Request): Promise<Response> {
  if (!sameOrigin(request)) return new Response(null, { status: 403 });
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY_BYTES) {
    return new Response(null, { status: 413 });
  }
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) return new Response(null, { status: 413 });
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return new Response(null, { status: 400 });
  }
  const result = await reportWatch(body);
  return new Response(null, { status: result ? 204 : 422 });
}

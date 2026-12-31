import { studentPlatform } from '../../../../../lib/student-platform';
import { unsubscribe } from '../../../../../lib/unsubscribe';

const noticeOf = (request: Request) => new URL(request.url).searchParams.get('notice') ?? '';

/**
 * The "unsubscribe" of a mail client (RFC 8058, ADR 0054): it posts here from its own servers, without a session or an
 * origin. The random id in the address is the permission, and all it does is withdraw that person's consent; the body
 * is not read.
 */
export async function POST(request: Request): Promise<Response> {
  const { platform } = await studentPlatform();
  const result = await unsubscribe(platform.id, noticeOf(request));
  // A link of no notice answers the same: there is nothing left to withdraw.
  return new Response(null, { status: result === 'failed' ? 500 : 200 });
}

/** A mail client that only opens the address shows the page instead. */
export function GET(request: Request): Response {
  const query = new URLSearchParams({ notice: noticeOf(request) }).toString();
  return new Response(null, {
    status: 303,
    headers: { Location: `/learn/unsubscribe?${query}` },
  });
}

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
 * The JSON of a request sent when a page is left (`sendOnLeave`), or the answer that refuses it: from another address,
 * too large, or not JSON. A route handler has none of the checks that Next.js makes for a server action.
 */
export async function leaveBody(
  request: Request,
  maxLength: number,
): Promise<{ body: unknown } | { refused: Response }> {
  const refuse = (status: number) => ({ refused: new Response(null, { status }) });
  if (!sameOrigin(request)) return refuse(403);
  if (Number(request.headers.get('content-length') ?? 0) > maxLength) return refuse(413);
  const text = await request.text();
  if (text.length > maxLength) return refuse(413);
  try {
    return { body: JSON.parse(text) as unknown };
  } catch {
    return refuse(400);
  }
}

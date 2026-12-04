import { withTenant } from '@openeduro/db';
import { handleBunnyWebhook } from '@openeduro/video';
import { z } from 'zod';
import { getOrm } from '../../../../../../lib/db';
import { getVideoDeps } from '../../../../../../lib/media';

/** Bunny sends small JSON messages; anything far larger is not one of them. */
const MAX_BODY_BYTES = 16 * 1024;

// A platform without a library answers like a wrong signature: the address does not tell who has one.
const STATUS = { updated: 200, ignored: 200, 'invalid-signature': 401, 'no-account': 401 } as const;

/** The body as text, or null once it grows past the limit (a chunked request has no length to check first). */
async function cappedText(request: Request): Promise<string | null> {
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

/**
 * Status webhooks of a platform's Bunny library (ADR 0024). The platform is in the address the creator pasted into
 * Bunny; the video module checks the signature with that platform's read-only key and reads the video's state from
 * Bunny's API (invariant 11). Any 2xx stops Bunny's retries, so only a refused signature (or a platform without a library) answers otherwise.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ tenantId: string }> },
): Promise<Response> {
  const { tenantId } = await params;
  if (!z.uuid().safeParse(tenantId).success) return new Response(null, { status: 404 });
  const declared = Number(request.headers.get('content-length') ?? 0);
  if (declared > MAX_BODY_BYTES) return new Response(null, { status: 413 });
  const body = await cappedText(request);
  if (body === null) return new Response(null, { status: 413 });

  const result = await withTenant(await getOrm(), tenantId, (em) =>
    handleBunnyWebhook({ em, tenantId }, getVideoDeps(), body, request.headers),
  );
  return new Response(null, { status: STATUS[result] });
}

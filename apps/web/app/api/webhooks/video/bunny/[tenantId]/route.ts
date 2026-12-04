import { withTenant } from '@openeduro/db';
import { handleBunnyWebhook } from '@openeduro/video';
import { z } from 'zod';
import { getOrm } from '../../../../../../lib/db';
import { getVideoDeps } from '../../../../../../lib/media';

/** Bunny sends small JSON messages; anything far larger is not one of them. */
const MAX_BODY_BYTES = 16 * 1024;

const STATUS = { updated: 200, ignored: 200, 'invalid-signature': 401, 'no-account': 404 } as const;

/**
 * Status webhooks of a platform's Bunny library (ADR 0024). The platform is in the address the creator pasted into
 * Bunny; the video module checks the signature with that platform's read-only key and reads the video's state from
 * Bunny's API (invariant 11). Any 2xx stops Bunny's retries, so only a refused signature or platform answers otherwise.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ tenantId: string }> },
): Promise<Response> {
  const { tenantId } = await params;
  if (!z.uuid().safeParse(tenantId).success) return new Response(null, { status: 404 });
  const declared = Number(request.headers.get('content-length') ?? 0);
  if (declared > MAX_BODY_BYTES) return new Response(null, { status: 413 });
  const body = await request.text();
  if (Buffer.byteLength(body) > MAX_BODY_BYTES) return new Response(null, { status: 413 });

  const result = await withTenant(await getOrm(), tenantId, (em) =>
    handleBunnyWebhook({ em, tenantId }, getVideoDeps(), body, request.headers),
  );
  return new Response(null, { status: STATUS[result] });
}

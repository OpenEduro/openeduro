import { withTenant } from '@openeduro/db';
import { handleBunnyWebhook } from '@openeduro/video';
import { z } from 'zod';
import { getOrm } from '../../../../../../lib/db';
import { getVideoDeps } from '../../../../../../lib/media';
import { cappedText } from '../../../../../../lib/request-body';

/** Bunny sends small JSON messages; anything far larger is not one of them. */
const MAX_BODY_BYTES = 16 * 1024;

// A platform without a library answers like a wrong signature: the address does not tell who has one.
const STATUS = { updated: 200, ignored: 200, 'invalid-signature': 401, 'no-account': 401 } as const;

/**
 * Status webhooks of a platform's Bunny library (ADR 0025). The platform is in the address the creator pasted into
 * Bunny; the video module checks the signature with that platform's read-only key and reads the video's state from
 * Bunny's API (invariant 11). Any 2xx stops Bunny's retries, so only a refused signature (or a platform without a library) answers otherwise.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ tenantId: string }> },
): Promise<Response> {
  const { tenantId } = await params;
  if (!z.uuid().safeParse(tenantId).success) return new Response(null, { status: 404 });
  const body = await cappedText(request, MAX_BODY_BYTES);
  if (body === null) return new Response(null, { status: 413 });

  const result = await withTenant(await getOrm(), tenantId, (em) =>
    handleBunnyWebhook({ em, tenantId }, getVideoDeps(), body, request.headers),
  );
  return new Response(null, { status: STATUS[result] });
}

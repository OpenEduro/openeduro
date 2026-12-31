import { withTenant } from '@openeduro/db';
import { handleMailingWebhook } from '@openeduro/mailing';
import { z } from 'zod';
import { getBus } from '../../../../../lib/bus';
import { getOrm } from '../../../../../lib/db';
import { getMailingDeps } from '../../../../../lib/mailing';
import { cappedText } from '../../../../../lib/request-body';

/** The services send one person, or a batch of small JSON events. */
const MAX_BODY_BYTES = 512 * 1024;

/**
 * Calls of a platform's mailing service: somebody unsubscribed or their address bounced (ADR 0049). A platform without
 * a service answers like a wrong signature: the address does not tell who has one.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ tenantId: string }> },
): Promise<Response> {
  const { tenantId } = await params;
  if (!z.uuid().safeParse(tenantId).success) return new Response(null, { status: 404 });
  const body = await cappedText(request, MAX_BODY_BYTES);
  if (body === null) return new Response(null, { status: 413 });
  const bus = await getBus();
  const result = await withTenant(await getOrm(), tenantId, (em) =>
    handleMailingWebhook({ em, tenantId }, getMailingDeps(), bus, body, request.headers),
  );
  return new Response(null, { status: result === 'received' ? 200 : 401 });
}

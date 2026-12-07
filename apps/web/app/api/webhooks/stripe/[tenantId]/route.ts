import { withTenant } from '@openeduro/db';
import { receiveKeysWebhook } from '@openeduro/payments';
import { z } from 'zod';
import { getBus } from '../../../../../lib/bus';
import { getOrm } from '../../../../../lib/db';
import { getPaymentDeps } from '../../../../../lib/payments';
import { cappedText } from '../../../../../lib/request-body';

/** Stripe's events are small JSON documents; anything far larger is not one of them. */
const MAX_BODY_BYTES = 512 * 1024;

// A platform without its own keys answers like a wrong signature: the address does not tell who has them.
const STATUS = { received: 200, ignored: 200, 'invalid-signature': 400 } as const;

/**
 * A platform's own webhook when it takes payments with its own Stripe keys (ADR 0030): the platform is in the address
 * the creator pasted into Stripe, and its own sealed webhook secret checks the signature (invariant 11).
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
    receiveKeysWebhook({ em, tenantId }, getPaymentDeps(), bus, {
      body,
      signature: request.headers.get('stripe-signature'),
    }),
  );
  return new Response(null, { status: STATUS[result] });
}

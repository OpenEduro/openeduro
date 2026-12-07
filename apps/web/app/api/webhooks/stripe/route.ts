import { receiveConnectWebhook } from '@openeduro/payments';
import { getBus } from '../../../../lib/bus';
import { getOrm } from '../../../../lib/db';
import { getPaymentDeps } from '../../../../lib/payments';
import { cappedText } from '../../../../lib/request-body';

/** Stripe's events are small JSON documents; anything far larger is not one of them. */
const MAX_BODY_BYTES = 512 * 1024;

// Any 2xx stops Stripe's retries, so only a refused signature answers otherwise.
const STATUS = { received: 200, ignored: 200, 'invalid-signature': 400 } as const;

/**
 * The installation's Connect webhook (ADR 0030): events of the platforms' connected accounts, signed with
 * STRIPE_WEBHOOK_SECRET (invariant 11). The payments module checks the signature, finds the account's platform and
 * keeps the event once; a job handles it. Without a Connect platform there is no such endpoint.
 */
export async function POST(request: Request): Promise<Response> {
  const secret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
  if (!secret) return new Response(null, { status: 404 });
  const body = await cappedText(request, MAX_BODY_BYTES);
  if (body === null) return new Response(null, { status: 413 });
  const result = await receiveConnectWebhook(await getOrm(), getPaymentDeps(), await getBus(), {
    body,
    signature: request.headers.get('stripe-signature'),
    secret,
  });
  return new Response(null, { status: STATUS[result] });
}

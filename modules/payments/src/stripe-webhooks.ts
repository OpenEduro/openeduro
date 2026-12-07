import type { MikroORM } from '@mikro-orm/postgresql';
import { withTenant } from '@openeduro/db';
import type { EventBus, TenantContext } from '@openeduro/platform';
import { z } from 'zod';
import { webhookSecret, type PaymentDeps } from './accounts';
import { verifyStripeSignature } from './signature';
import { receiveStripeEvent, tenantOfStripeAccount } from './stripe-events';

/**
 * What a webhook answers: `received` (kept, or kept before) and `ignored` stop Stripe's retries; a refused signature
 * does not.
 */
export type StripeWebhookResult = 'received' | 'ignored' | 'invalid-signature';

/** A delivery as it arrived: the raw body (the signature covers it byte for byte) and its `Stripe-Signature`. */
export interface StripeDelivery {
  body: string;
  signature: string | null;
}

/** Only what the webhook needs; the handler reads the event again from Stripe (stripe-events.ts). */
const EVENT = z.object({
  id: z.string().regex(/^evt_[A-Za-z0-9_]{1,250}$/),
  type: z.string().min(1).max(100),
  account: z
    .string()
    .regex(/^acct_[A-Za-z0-9]{1,250}$/)
    .optional(),
});
type DeliveredEvent = z.infer<typeof EVENT>;

function eventOf(body: string): DeliveredEvent | null {
  try {
    const parsed = EVENT.safeParse(JSON.parse(body));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * The installation's Connect webhook (ADR 0030): events of the platforms' connected accounts, signed with the
 * installation's endpoint secret. The account's platform is found through Stripe and checked against the platform's
 * own record, so a signed event of an account no platform linked is ignored.
 */
export async function receiveConnectWebhook(
  orm: MikroORM,
  deps: PaymentDeps,
  events: EventBus,
  { body, signature, secret }: StripeDelivery & { secret: string },
  now?: number,
): Promise<StripeWebhookResult> {
  if (!verifyStripeSignature(body, signature, secret, now)) return 'invalid-signature';
  const event = eventOf(body);
  if (!event?.account) return 'ignored';
  const tenantId = await tenantOfStripeAccount(orm, deps, event.account);
  if (!tenantId) return 'ignored';
  await withTenant(orm, tenantId, (em) =>
    receiveStripeEvent({ em, tenantId }, events, { stripeEventId: event.id, type: event.type }),
  );
  return 'received';
}

/**
 * A platform's own webhook in `keys` mode (ADR 0030): its address names the platform, and the platform's own sealed
 * secret checks the signature. A platform without keys answers like a wrong signature, so the address tells nobody
 * which platforms use their own keys.
 */
export async function receiveKeysWebhook(
  context: TenantContext,
  deps: PaymentDeps,
  events: EventBus,
  { body, signature }: StripeDelivery,
  now?: number,
): Promise<StripeWebhookResult> {
  const secret = await webhookSecret(context, deps);
  if (!secret || !verifyStripeSignature(body, signature, secret, now)) return 'invalid-signature';
  const event = eventOf(body);
  if (!event) return 'ignored';
  await receiveStripeEvent(context, events, { stripeEventId: event.id, type: event.type });
  return 'received';
}

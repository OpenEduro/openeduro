import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { SIGNATURE_HEADER } from './activecampaign';
import type { MailingProvider } from './rules';

/** The most people read from one call. */
const CONTACTS_MAX = 1_000;
const ID = z
  .union([z.string(), z.number()])
  .transform(String)
  .pipe(z.string().regex(/^[\w-]{1,64}$/));
const EVENT = z.object({ id: ID.optional(), subscriber: z.object({ id: ID }).optional() });

function signed(body: string, secret: string, given: string | null): boolean {
  if (!given) return false;
  const expected = createHmac('sha256', secret).update(body).digest();
  const received = Buffer.from(given.trim(), 'hex');
  return received.length === expected.length && timingSafeEqual(received, expected);
}

function mailerLiteIds(body: string): string[] {
  let read: unknown;
  try {
    read = JSON.parse(body);
  } catch {
    return [];
  }
  const batch = z.object({ events: z.array(z.unknown()) }).safeParse(read);
  return (batch.success ? batch.data.events : [read]).flatMap((each) => {
    const event = EVENT.safeParse(each);
    // The person's own events name them at the top, others within `subscriber`.
    const id = event.data?.subscriber?.id ?? event.data?.id;
    return id ? [id] : [];
  });
}

function activeCampaignIds(body: string): string[] {
  const id = ID.safeParse(new URLSearchParams(body).get('contact[id]'));
  return id.success ? [id.data] : [];
}

/**
 * The people a signed call is about, by the service's ids; null when the signature is not right. What happened to them
 * is not read from it: the job asks the service (ADR 0049), so a late or repeated call does no harm.
 */
export function webhookContacts(
  provider: MailingProvider,
  secret: string,
  body: string,
  headers: Headers,
): string[] | null {
  const header = provider === 'mailerlite' ? 'signature' : SIGNATURE_HEADER;
  if (!signed(body, secret, headers.get(header))) return null;
  const ids = provider === 'mailerlite' ? mailerLiteIds(body) : activeCampaignIds(body);
  return [...new Set(ids)].slice(0, CONTACTS_MAX);
}

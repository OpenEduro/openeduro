import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { GOOGLE_CALLBACK_PATH } from './calendar-forms';

// The browser's way to Google's consent screen and back (ADR 0059). A cookie holds what proves that the one who comes
// back is the one who left: nobody can make a creator connect somebody else's calendar.

const panel = () => new URL(process.env.BETTER_AUTH_URL ?? 'http://localhost:3000');
const secure = () => panel().protocol === 'https:';

export const googleRedirectUri = (): string => `${panel().origin}${GOOGLE_CALLBACK_PATH}`;

/** `__Host-`: only the panel's own address can set it, not a student area on a subdomain. */
export const consentCookie = () => ({
  name: secure() ? '__Host-openeduro-google' : 'openeduro-google',
  options: {
    httpOnly: true,
    secure: secure(),
    sameSite: 'lax',
    path: '/',
    maxAge: 600,
  } as const,
});

const CONSENT = z.object({ tenantId: z.uuid(), state: z.string(), verifier: z.string() });
type Consent = z.output<typeof CONSENT>;

export const packConsent = (consent: Consent): string => JSON.stringify(consent);

/** The consent this browser left with, when it is for this platform and Google sent its state back. */
export function unpackConsent(
  cookie: string | undefined,
  { tenantId, state }: { tenantId: string; state: string },
): Consent | null {
  let value: unknown;
  try {
    value = JSON.parse(cookie ?? '');
  } catch {
    return null;
  }
  const consent = CONSENT.safeParse(value);
  if (!consent.success || consent.data.tenantId !== tenantId) return null;
  const sent = Buffer.from(state);
  const kept = Buffer.from(consent.data.state);
  return sent.length === kept.length && timingSafeEqual(sent, kept) ? consent.data : null;
}

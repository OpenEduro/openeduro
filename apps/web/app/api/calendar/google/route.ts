import { connectGoogle } from '@openeduro/booking';
import { cookies } from 'next/headers';
import { NextResponse, type NextRequest } from 'next/server';
import { getBus } from '../../../../lib/bus';
import { calendarNotice, type CalendarNotice } from '../../../../lib/calendar-forms';
import { getCalendarDeps, tenantTransactions } from '../../../../lib/calendars';
import { consentCookie, googleRedirectUri, unpackConsent } from '../../../../lib/google-consent';
import { managedPlatform } from '../../../../lib/platform';
import { INTEGRATIONS_SETTINGS_PATH } from '../../../../lib/settings-paths';

/**
 * Google sends the creator back here with a code, or with their refusal (ADR 0059). Owners and admins only, in the
 * browser that left; the result goes to "Integracje" as one word.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const back = (result: 'connected' | CalendarNotice) => {
    const url = new URL(INTEGRATIONS_SETTINGS_PATH, googleRedirectUri());
    url.searchParams.set('google', result);
    return NextResponse.redirect(url, 303);
  };
  const tenantId = await managedPlatform();
  if (!tenantId) return back('unexpected');
  const jar = await cookies();
  const { name, options } = consentCookie();
  const kept = jar.get(name)?.value;
  // Once only.
  jar.set(name, '', { ...options, maxAge: 0 });
  const { searchParams } = request.nextUrl;
  const consent = unpackConsent(kept, { tenantId, state: searchParams.get('state') ?? '' });
  if (!consent) return back('expired');
  const code = searchParams.get('code');
  if (!code) return back(searchParams.get('error') === 'access_denied' ? 'denied' : 'unexpected');
  try {
    await connectGoogle(await tenantTransactions(tenantId), getCalendarDeps(), await getBus(), {
      code,
      verifier: consent.verifier,
      redirectUri: googleRedirectUri(),
    });
  } catch (error) {
    const notice = calendarNotice(error);
    // The kind only: a database error quotes the account and its sealed permission (invariant 11).
    const kind = error instanceof Error ? error.name : 'unknown';
    console.error(`Connecting Google failed: ${kind}, ${notice}`);
    return back(notice);
  }
  return back('connected');
}

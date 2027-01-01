'use server';

import { connectZoom, disconnectService, googleAuthorization } from '@openeduro/booking';
import { CALENDAR_SERVICES } from '@openeduro/booking/rules';
import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { AVAILABILITY_PATH } from '../../../../../../lib/booking-forms';
import { getBus } from '../../../../../../lib/bus';
import {
  calendarNotice,
  zoomErrors,
  type CalendarNotice,
} from '../../../../../../lib/calendar-forms';
import { getCalendarDeps, tenantTransactions } from '../../../../../../lib/calendars';
import {
  consentCookie,
  googleRedirectUri,
  packConsent,
} from '../../../../../../lib/google-consent';
import { managedPlatform } from '../../../../../../lib/platform';
import { INTEGRATIONS_SETTINGS_PATH } from '../../../../../../lib/settings-paths';

// "Kalendarz i spotkania" on "Integracje" (ADR 0059), for owners and admins. Server actions are public endpoints:
// anything of another shape gets the generic failure.

export type CalendarResult = { ok: true } | { ok: false; notice: CalendarNotice };
const UNEXPECTED: CalendarResult = { ok: false, notice: 'unexpected' };

function failed(what: string, error: unknown): CalendarResult {
  const notice = calendarNotice(error);
  // The kind only: the input holds keys (invariant 11).
  if (notice === 'unexpected') {
    console.error(`${what} failed:`, error instanceof Error ? error.name : 'unknown');
  }
  return { ok: false, notice };
}

function refreshScreens(): void {
  revalidatePath(INTEGRATIONS_SETTINGS_PATH);
  revalidatePath(AVAILABILITY_PATH);
}

/** "Połącz z Google": off to Google's consent screen, which sends the browser back to `/api/calendar/google`. */
export async function connectGoogleAction(): Promise<void> {
  const tenantId = await managedPlatform();
  const deps = getCalendarDeps();
  if (!tenantId || !deps.google) redirect(`${INTEGRATIONS_SETTINGS_PATH}?google=unexpected`);
  const { url, state, verifier } = googleAuthorization(deps, { redirectUri: googleRedirectUri() });
  const { name, options } = consentCookie();
  (await cookies()).set(name, packConsent({ tenantId, state, verifier }), options);
  redirect(url);
}

const KEYS = z.object({
  accountId: z.string().max(1000),
  clientId: z.string().max(1000),
  clientSecret: z.string().max(1000),
});

export async function connectZoomAction(values: unknown): Promise<CalendarResult> {
  const tenantId = await managedPlatform();
  const keys = KEYS.safeParse(values);
  if (!tenantId || !keys.success || Object.keys(zoomErrors(keys.data)).length > 0) {
    return UNEXPECTED;
  }
  try {
    const transactions = await tenantTransactions(tenantId);
    await connectZoom(transactions, getCalendarDeps(), await getBus(), keys.data);
  } catch (error) {
    return failed('Connecting Zoom', error);
  }
  refreshScreens();
  return { ok: true };
}

export async function disconnectCalendarAction(service: unknown): Promise<CalendarResult> {
  const tenantId = await managedPlatform();
  const which = z.enum(CALENDAR_SERVICES).safeParse(service);
  if (!tenantId || !which.success) return UNEXPECTED;
  try {
    await disconnectService(await tenantTransactions(tenantId), getCalendarDeps(), which.data);
  } catch (error) {
    return failed('Disconnecting a service', error);
  }
  refreshScreens();
  return { ok: true };
}
